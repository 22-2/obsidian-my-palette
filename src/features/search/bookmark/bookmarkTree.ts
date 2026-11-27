import type { BookmarkEntry } from "src/core/bookmarkEntry";
import { bookmarkLabel } from "src/features/search/bookmark/bookmarks";

/**
 * グループへのインデックスのパス。最上位の一覧の何番目、その中の何番目、と辿る。空なら最上位。
 * Why: タイトルは重複できるが、位置なら同名のグループを区別できる。
 */
export type BookmarkGroupPath = readonly number[];

/** 木の中の1つの項目。`path` は探索の起点から数えたインデックス。 */
export interface BookmarkNode {
	entry: BookmarkEntry;
	path: BookmarkGroupPath;
	/** 探索の起点から、この項目を直接持つグループまでのタイトル。 */
	trail: readonly string[];
}

/**
 * `path` が指すグループの項目の一覧。パスが空なら最上位の一覧。
 * 辿る途中で項目が無い、またはグループでなければ undefined。
 */
export function bookmarkListAt(
	items: readonly BookmarkEntry[],
	path: BookmarkGroupPath,
): readonly BookmarkEntry[] | undefined {
	let list = items;
	for (const index of path) {
		const entry = list[index];
		if (entry?.type !== "group") return undefined;
		list = entry.items ?? [];
	}
	return list;
}

/** `path` に沿って辿ったグループのタイトル。辿れなければ undefined。 */
export function bookmarkGroupTitles(
	items: readonly BookmarkEntry[],
	path: BookmarkGroupPath,
): string[] | undefined {
	const titles: string[] = [];
	let list = items;
	for (const index of path) {
		const entry = list[index];
		if (entry?.type !== "group") return undefined;
		titles.push(bookmarkLabel(entry));
		list = entry.items ?? [];
	}
	return titles;
}

/** `list` の直下の項目。`parentPath` は `list` 自身へのパス。 */
export function bookmarkChildren(
	list: readonly BookmarkEntry[],
	parentPath: BookmarkGroupPath,
): BookmarkNode[] {
	return list.map((entry, index) => ({ entry, path: [...parentPath, index], trail: [] }));
}

/** `list` の子孫すべて(グループも含む)を、木の順に並べる。 */
export function bookmarkDescendants(
	list: readonly BookmarkEntry[],
	parentPath: BookmarkGroupPath,
	trail: readonly string[] = [],
): BookmarkNode[] {
	return list.flatMap((entry, index) => {
		const path = [...parentPath, index];
		const node: BookmarkNode = { entry, path, trail };
		if (entry.type !== "group") return [node];
		return [
			node,
			...bookmarkDescendants(entry.items ?? [], path, [...trail, bookmarkLabel(entry)]),
		];
	});
}
