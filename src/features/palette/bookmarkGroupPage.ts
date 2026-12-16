import type { App } from "obsidian";
import type { BookmarkGroupResult } from "src/core/results";
import {
	openPageOf,
	type PalettePage,
	type PaletteRoute,
} from "src/features/palette/PaletteSearchSession";
import { getBookmarksInstance } from "src/features/search/bookmark/bookmarks";
import { bookmarkGroupTitles } from "src/features/search/bookmark/bookmarkTree";

/** いま見ているグループへのインデックスのパス。ツリービューで入っていなければ最上位なので空。 */
export function bookmarkGroupPathOf(route: PaletteRoute): readonly number[] {
	const page = openPageOf(route);
	return page?.kind === "bookmark-group" ? page.path : [];
}

export type BookmarkGroupPage = Extract<PalettePage, { kind: "bookmark-group" }>;

/**
 * グループの行から、同じパレットのまま入るページを作る。タイトルは、いまの木から辿り直す。
 * グループが検索のあとに移動・削除されていたら undefined。
 */
export function bookmarkGroupPage(
	app: App,
	result: BookmarkGroupResult,
): BookmarkGroupPage | undefined {
	const titles = bookmarkGroupTitles(getBookmarksInstance(app)?.items ?? [], result.groupPath);
	return titles && { kind: "bookmark-group", path: result.groupPath, titles };
}
