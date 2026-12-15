import type { App, TFile } from "obsidian";
import type { PaletteResult } from "src/core/results";
import { normalizeFrontmatterPrior } from "src/core/frontmatter";
import { t } from "src/i18n";

export const PALETTE_SORT_KEYS = [
	"name",
	"path",
	"modified",
	"created",
	"recent",
	"prior",
] as const;

export type PaletteSortKey = (typeof PALETTE_SORT_KEYS)[number];

/**
 * Everything 本体が並べ替えられるキー。HTTP サーバーと es.exe の両方が受け付けるものに限る。
 * 作成日時は HTTP サーバーが受け付けず、最近開いた順と prior は Everything が知らない。
 */
export const EVERYTHING_SORT_KEYS = [
	"name",
	"path",
	"modified",
] as const satisfies readonly PaletteSortKey[];
export type PaletteSortMode = "file" | "link" | "backlink" | "bookmark" | "everything";

export interface PaletteSort {
	key: PaletteSortKey;
	desc: boolean;
}

export interface PaletteSortPresentation {
	label: string;
	title: string;
}

const SORT_LABELS: Record<PaletteSortKey, string> = {
	name: t("sorting.name"),
	path: t("sorting.path"),
	modified: t("sorting.modified"),
	created: t("sorting.created"),
	recent: t("sorting.recent"),
	prior: t("sorting.prior"),
};

/** ブックマークは、ファイルを指す行だけが並べ替えの対象。検索とグループの行は動かさない。 */
type SortablePaletteResult =
	| Extract<PaletteResult, { mode: "file" | "link" | "backlink" }>
	| (Extract<PaletteResult, { mode: "bookmark" }> & { file: TFile });

function isSortableResult(result: PaletteResult): result is SortablePaletteResult {
	return (
		result.mode === "file" ||
		result.mode === "link" ||
		result.mode === "backlink" ||
		(result.mode === "bookmark" && result.file !== undefined)
	);
}

const collator = new Intl.Collator(undefined, { numeric: true, sensitivity: "base" });

export function isPaletteSortableMode(mode: string): mode is PaletteSortMode {
	return (
		mode === "file" ||
		mode === "link" ||
		mode === "backlink" ||
		mode === "bookmark" ||
		mode === "everything"
	);
}

/**
 * 検索の側で並べ替えるモード。結果は検索が返した上位の件数だけなので、手元では並べ直さず、
 * 並べ替えを変えたら検索をやり直す。
 */
export function isSearchSortedMode(mode: PaletteSortMode): boolean {
	return mode === "everything";
}

/** モードが選べる並べ替えのキー。並べ替えのメニューは、どのモードでもこの一覧から作る。 */
export function paletteSortKeys(mode: PaletteSortMode): readonly PaletteSortKey[] {
	return mode === "everything" ? EVERYTHING_SORT_KEYS : PALETTE_SORT_KEYS;
}

export function defaultSortDirection(key: PaletteSortKey): boolean {
	return key === "modified" || key === "created" || key === "prior";
}

export function paletteSortPresentation(sorting: PaletteSort | undefined): PaletteSortPresentation {
	if (!sorting) {
		const label = t("sorting.default");
		return { label, title: label };
	}
	const label = SORT_LABELS[sorting.key];
	const direction = sorting.desc ? t("sorting.descending") : t("sorting.ascending");
	return {
		label: `${label} ${sorting.desc ? "↓" : "↑"}`,
		title: `${label} · ${direction}`,
	};
}

/**
 * ピン留めされたブックマークを、元の順序を保ったまま先頭へ集める。並べ替えのあとに適用する。
 * Why: ピン留めは、並べ替えのキーに関わらず、いつも最初に見えるべきだから。
 */
export function pinnedBookmarksFirst(results: readonly PaletteResult[]): PaletteResult[] {
	const isPinned = (result: PaletteResult): boolean =>
		result.mode === "bookmark" && result.pinned === true;
	return [...results.filter(isPinned), ...results.filter((result) => !isPinned(result))];
}

/** ファイル関連の結果だけを、他の行の位置を保ったまま並べ替える。 */
export function sortPaletteResults(
	app: App,
	results: readonly PaletteResult[],
	sorting: PaletteSort | undefined,
): PaletteResult[] {
	if (!sorting) return [...results];
	const indexes: number[] = [];
	const recent = new Map(
		(app.workspace.getLastOpenFiles?.() ?? []).map((filePath, index) => [filePath, index]),
	);
	const rows: Array<{
		result: SortablePaletteResult;
		index: number;
		value: string | number | undefined;
	}> = [];
	for (const [index, result] of results.entries()) {
		if (!isSortableResult(result)) continue;
		indexes.push(index);
		rows.push({ result, index, value: sortValue(app, result, sorting.key, recent) });
	}
	rows.sort((left, right) => {
		const { value: a } = left;
		const { value: b } = right;
		// 欠損値は昇順・降順のどちらでも末尾に置く。
		if (a === undefined || b === undefined) {
			if (a === b) return left.index - right.index;
			return a === undefined ? 1 : -1;
		}
		const comparison =
			typeof a === "number" && typeof b === "number"
				? a - b
				: collator.compare(String(a), String(b));
		return (sorting.desc ? -comparison : comparison) || left.index - right.index;
	});
	const sorted = [...results];
	indexes.forEach((index, position) => {
		sorted[index] = rows[position].result;
	});
	return sorted;
}

function sortValue(
	app: App,
	result: SortablePaletteResult,
	key: PaletteSortKey,
	recent: ReadonlyMap<string, number>,
): string | number | undefined {
	const file = result.file;
	switch (key) {
		case "name":
			return result.primary;
		case "path":
			return result.mode === "file" ? result.vaultPath : result.file.path;
		case "modified": {
			const modified =
				result.mode === "file" ? (result.mtime ?? file?.stat.mtime) : file?.stat.mtime;
			return typeof modified === "number" && Number.isFinite(modified) ? modified : undefined;
		}
		case "created":
			return finite(file?.stat.ctime);
		case "recent": {
			return recent.get(result.mode === "file" ? result.vaultPath : result.file.path);
		}
		case "prior": {
			const prior =
				result.mode === "file"
					? result.prior
					: file
						? normalizeFrontmatterPrior(
								app.metadataCache.getFileCache(file)?.frontmatter?.prior,
							)
						: undefined;
			return finite(prior);
		}
	}
}

function finite(value: number | undefined): number | undefined {
	return typeof value === "number" && Number.isFinite(value) ? value : undefined;
}
