import type { App } from "obsidian";
import { type DBSchema, type IDBPDatabase, openDB } from "idb";
import {
	getUserIgnoreFilters,
	isUserIgnoreFilterRegex,
	isUserIgnoredPathWithFilters,
} from "src/features/ignored-notes/ignoredPaths";
import { getVaultId, getVaultPathKey } from "src/platform/vaultIdentity";
import {
	parseIgnoredNoteFrontmatter,
	type IgnoredNoteIndexEntry,
} from "src/features/ignored-notes/ignoredNoteEntry";
import { ignoredNotePathParts } from "src/features/ignored-notes/ignoredNotePath";
import {
	collectVaultPaths,
	mapWithConcurrency,
} from "src/features/ignored-notes/ignoredNoteScanner";
import { DATABASE_NAMES } from "src/platform/databaseNames";
import { logger } from "src/core/logger";

export type { IgnoredNoteIndexEntry } from "src/features/ignored-notes/ignoredNoteEntry";

const DATABASE_VERSION = 1;
// 5: 項目にプロパティを足した。古い索引は読み直す。
const INDEX_SCHEMA_VERSION = 5;
const INDEX_TTL_MS = 24 * 60 * 60 * 1000;
const SCAN_CONCURRENCY = 8;
const PROGRESS_INTERVAL = 250;

interface StoredIgnoredNoteIndexEntry extends IgnoredNoteIndexEntry {
	vaultId: string;
	key: string;
}

interface IgnoredNoteIndexMeta {
	vaultId: string;
	schemaVersion: number;
	filterFingerprint: string;
	lastScannedAt: number;
}

interface IgnoredNoteIndexDatabase extends DBSchema {
	notes: {
		key: string;
		value: StoredIgnoredNoteIndexEntry;
		indexes: { byVault: string };
	};
	meta: {
		key: string;
		value: IgnoredNoteIndexMeta;
	};
}

function fingerprint(filters: readonly string[]): string {
	return filters
		.map((filter) => filter.toLocaleLowerCase())
		.sort()
		.join("\n");
}

/**
 * Obsidian の除外ファイルを索引にする。通常のパレットがスキャンの費用を払わないように分けてある。
 * 索引は作り直せるキャッシュであり、2つ目の正とする情報源ではない。
 */
export class IgnoredNoteIndex {
	private readonly current = new Map<string, IgnoredNoteIndexEntry>();
	private readonly currentVaultId: string;
	private databasePromise?: Promise<IDBPDatabase<IgnoredNoteIndexDatabase>>;
	private loadPromise?: Promise<void>;
	private scanPromise?: Promise<void>;
	private loaded = false;
	private filterFingerprint = "";
	private lastScannedAt = 0;

	constructor(private readonly app: App) {
		this.currentVaultId = getVaultId(app);
	}

	async getEntries(): Promise<IgnoredNoteIndexEntry[]> {
		await this.ensureLoaded();
		const filters = getUserIgnoreFilters(this.app);
		const filtersChanged = fingerprint(filters) !== this.filterFingerprint;
		if ((filtersChanged || this.needsScan()) && !this.scanPromise) {
			// プラグインが読み込まれたままでも、除外の設定は変わりうる。ユーザーが
			// Obsidian の除外フィルターを編集した後、索引の TTL の間ずっと接頭辞が壊れて見えないよう、
			// 明示的な `i ` 検索で再スキャンするまで待たない。
			if (filtersChanged || this.current.size === 0) await this.rebuild();
			else void this.rebuild();
		}
		return [...this.current.values()];
	}

	async rebuild(): Promise<void> {
		if (this.scanPromise) return this.scanPromise;
		this.scanPromise = this.scan();
		try {
			await this.scanPromise;
		} finally {
			this.scanPromise = undefined;
		}
	}

	async dispose(): Promise<void> {
		if (!this.databasePromise) return;
		const database = await this.getDatabase();
		database.close();
	}

	private getDatabase(): Promise<IDBPDatabase<IgnoredNoteIndexDatabase>> {
		this.databasePromise ??= openDB<IgnoredNoteIndexDatabase>(
			DATABASE_NAMES.ignoredNotes,
			DATABASE_VERSION,
			{
				upgrade(database) {
					if (!database.objectStoreNames.contains("notes")) {
						const store = database.createObjectStore("notes", { keyPath: "key" });
						store.createIndex("byVault", "vaultId");
					}
					if (!database.objectStoreNames.contains("meta"))
						database.createObjectStore("meta");
				},
			},
		);
		return this.databasePromise;
	}

	private async ensureLoaded(): Promise<void> {
		if (this.loaded) return;
		this.loadPromise ??= this.load();
		await this.loadPromise;
	}

	private async load(): Promise<void> {
		const database = await this.getDatabase();
		const filters = getUserIgnoreFilters(this.app);
		this.filterFingerprint = fingerprint(filters);
		const [entries, meta] = await Promise.all([
			database.getAllFromIndex("notes", "byVault", this.currentVaultId),
			database.get("meta", this.currentVaultId),
		]);
		const canReuseEntries =
			meta?.schemaVersion === INDEX_SCHEMA_VERSION &&
			meta.filterFingerprint === this.filterFingerprint;
		if (canReuseEntries) {
			for (const entry of entries) this.current.set(entry.path, this.toPublicEntry(entry));
			this.lastScannedAt = meta.lastScannedAt;
		} else {
			// `prior` やタグの追加のように項目の形が変わったときは、除外された結果を返す前に
			// 作り直す必要がある。さもないと、最初の検索が古いデータを使ってしまうため。
			logger.debug("Obsidian-excluded index requires rebuild", { entries: entries.length });
		}
		this.loaded = true;
		logger.debug("Loaded Obsidian-excluded index", { entries: this.current.size });
	}

	private needsScan(): boolean {
		return Date.now() - this.lastScannedAt >= INDEX_TTL_MS;
	}

	private async scan(): Promise<void> {
		await this.ensureLoaded();
		const filters = getUserIgnoreFilters(this.app);
		const roots = filters.filter((filter) => !isUserIgnoreFilterRegex(filter));
		const regexCount = filters.length - roots.length;
		const scanRoots = regexCount > 0 ? [...roots, ""] : roots;
		if (regexCount > 0)
			logger.debug("Scanning Vault root to resolve ignored regex filters", {
				count: regexCount,
			});
		logger.debug("Scanning Obsidian-excluded files", {
			roots: scanRoots,
			cachedEntries: this.current.size,
		});
		const paths = (await collectVaultPaths(this.app, scanRoots)).filter((path) =>
			isUserIgnoredPathWithFilters(filters, path),
		);
		const next = new Map<string, IgnoredNoteIndexEntry>();
		let processed = 0;
		const scanned = await mapWithConcurrency(paths, SCAN_CONCURRENCY, async (path) => {
			const entry = await this.readEntry(path, this.current.get(path));
			processed += 1;
			if (
				processed === 1 ||
				processed % PROGRESS_INTERVAL === 0 ||
				processed === paths.length
			)
				logger.debug("Scanning Obsidian-excluded files", {
					processed,
					total: paths.length,
				});
			return entry;
		});
		for (const entry of scanned) {
			if (entry) next.set(entry.path, entry);
		}
		this.filterFingerprint = fingerprint(filters);
		await this.save(next);
		this.current.clear();
		for (const [path, entry] of next) this.current.set(path, entry);
		this.lastScannedAt = Date.now();
		logger.debug("Finished scanning Obsidian-excluded files", { entries: next.size });
	}

	private async readEntry(
		path: string,
		cached: IgnoredNoteIndexEntry | undefined,
	): Promise<IgnoredNoteIndexEntry | undefined> {
		try {
			const stat = await this.app.vault.adapter.stat(path);
			if (!stat) return undefined;
			if (cached && cached.mtime === stat.mtime && cached.size === stat.size) return cached;
			const parts = ignoredNotePathParts(path);
			const content =
				parts.extension === "md" ? await this.app.vault.adapter.read(path) : undefined;
			const frontmatter =
				content === undefined
					? { aliases: [], keywords: [], properties: {}, tags: [] }
					: parseIgnoredNoteFrontmatter(content);
			return {
				path,
				...parts,
				aliases: frontmatter.aliases,
				keywords: frontmatter.keywords,
				properties: frontmatter.properties,
				tags: frontmatter.tags,
				prior: frontmatter.prior,
				mtime: stat.mtime,
				size: stat.size,
			};
		} catch (error) {
			logger.debug(`Failed to index ignored file ${path}`, error);
			// 同期やロックによる一時的なエラーでは、以前の索引の項目を残す。元のファイルが
			// また読めるようになれば、後の TTL の更新で置き換えられる。
			return cached;
		}
	}

	private async save(entries: ReadonlyMap<string, IgnoredNoteIndexEntry>): Promise<void> {
		const database = await this.getDatabase();
		const transaction = database.transaction("notes", "readwrite");
		const existing = await transaction.store.index("byVault").getAll(this.currentVaultId);
		const nextKeys = new Set(entries.keys());
		for (const entry of existing) {
			if (!nextKeys.has(entry.path)) await transaction.store.delete(entry.key);
		}
		for (const entry of entries.values())
			await transaction.store.put({
				...entry,
				vaultId: this.currentVaultId,
				key: getVaultPathKey(this.currentVaultId, entry.path),
			});
		await transaction.done;
		await database.put(
			"meta",
			{
				vaultId: this.currentVaultId,
				schemaVersion: INDEX_SCHEMA_VERSION,
				filterFingerprint: this.filterFingerprint,
				lastScannedAt: Date.now(),
			},
			this.currentVaultId,
		);
	}

	private toPublicEntry(entry: StoredIgnoredNoteIndexEntry): IgnoredNoteIndexEntry {
		return {
			path: entry.path,
			basename: entry.basename,
			extension: entry.extension,
			aliases: entry.aliases,
			keywords: entry.keywords,
			properties: entry.properties,
			tags: entry.tags,
			prior: entry.prior,
			mtime: entry.mtime,
			size: entry.size,
		};
	}
}
