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

/**
 * `path` が指すグループの項目そのもの。追加や作成の親にする。
 * 空のパスは最上位なので undefined。辿れないときも undefined になるので、有効かどうかは
 * `bookmarkListAt` で確かめる。
 */
export function bookmarkGroupAt(
	items: readonly BookmarkEntry[],
	path: BookmarkGroupPath,
): BookmarkEntry | undefined {
	if (path.length === 0 || !bookmarkListAt(items, path)) return undefined;
	const parentList = bookmarkListAt(items, path.slice(0, -1));
	return parentList?.[path[path.length - 1]];
}

/**
 * タイトルをたどって、最上位から入れ子のグループへのパスを求める。同じタイトルが並ぶときは最初のもの。
 * 途中でタイトルのグループが見つからなければ、そこまでに見つかった範囲で止める(空なら最上位)。
 * Why: 覚えたグループが名前の変更や削除で無くなっても、その上のグループからは始められるため。
 */
export function bookmarkGroupPathByTitles(
	items: readonly BookmarkEntry[],
	titles: readonly string[],
): { path: number[]; titles: string[] } {
	const path: number[] = [];
	const found: string[] = [];
	let list = items;
	for (const title of titles) {
		const index = list.findIndex(
			(entry) => entry.type === "group" && bookmarkLabel(entry) === title,
		);
		if (index < 0) break;
		path.push(index);
		found.push(title);
		list = list[index].items ?? [];
	}
	return { path, titles: found };
}

/** `list` の子孫のファイルのパスを、木の順に重複なく並べる。入れ子のグループの中も含む。 */
export function bookmarkFilePaths(list: readonly BookmarkEntry[]): string[] {
	const paths = bookmarkDescendants(list, []).flatMap(({ entry }) =>
		entry.type === "file" && entry.path ? [entry.path] : [],
	);
	return [...new Set(paths)];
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
