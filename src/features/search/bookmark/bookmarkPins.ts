import type { App } from "obsidian";
import type { BookmarkEntry } from "src/core/bookmarkEntry";
import { DATABASE_NAMES } from "src/platform/databaseNames";
import { RecentIdStore } from "src/platform/recentIdStore";

/** 検索のたびに引く、ピン留めされたブックマークの有無。 */
export interface BookmarkPinSource {
	has(key: string): boolean;
}

export const EMPTY_BOOKMARK_PIN_SOURCE: BookmarkPinSource = { has: () => false };

/**
 * ピン留めの鍵。コアのブックマークの項目には ID が無く、ファイルは同じパスなら同じ鍵になる。
 * グループは、最上位からのタイトルをたどった名前で見分ける。
 */
export function bookmarkPinKey(
	entry: BookmarkEntry,
	groupTitles: readonly string[],
): string | undefined {
	if (entry.type === "file" && entry.path) return `file:${entry.path}`;
	if (entry.type === "search" && entry.query) return `search:${entry.query}`;
	if (entry.type === "group") return `group:${groupTitles.join("/")}`;
	return undefined;
}

/**
 * ブックマークのピン留め。コアのブックマークのデータには書き込まず、このプラグインのデータベースに持つ。
 * Why: コアのデータに独自の項目を足すと、同期やほかのプラグインとの共存で形式を汚してしまうため。
 */
export class BookmarkPins implements BookmarkPinSource {
	private readonly store: RecentIdStore;

	constructor(app: App) {
		this.store = new RecentIdStore(app, {
			databaseName: DATABASE_NAMES.bookmarkPins,
			idField: "id",
			migrationName: "bookmark pins",
			maxEntries: 10000,
			label: "bookmark pins",
		});
	}

	async load(): Promise<void> {
		await this.store.load();
	}

	has(key: string): boolean {
		return this.store.getIds().includes(key);
	}

	/** すべてピン留め済みなら全部外し、そうでなければ、まだのものをピン留めする。 */
	toggle(keys: readonly string[]): void {
		const unique = [...new Set(keys)];
		if (unique.length === 0) return;
		const pinned = this.store.getIds();
		if (unique.every((key) => pinned.includes(key))) {
			this.store.setIds(pinned.filter((key) => !unique.includes(key)));
			return;
		}
		this.store.setIds([...pinned, ...unique.filter((key) => !pinned.includes(key))]);
	}

	dispose(): Promise<void> {
		return this.store.dispose();
	}
}
