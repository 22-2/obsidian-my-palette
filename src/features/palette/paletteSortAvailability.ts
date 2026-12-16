import type { PaletteMode } from "src/core/results";
import {
	isPaletteSortableMode,
	isSearchSortedMode,
	paletteSortKeys,
	type PaletteSortKey,
} from "src/core/paletteSorting";
import type { PaletteRoute } from "src/features/palette/PaletteSearchSession";

/** 表の列で並べられる基準。作成日時と最近開いた順は列にない。 */
const TABLE_SORT_KEYS: readonly PaletteSortKey[] = ["name", "path", "modified", "prior"];

export interface PaletteSortContext {
	/** Home にモードの一覧を出す画面。その Home では並べ替えない。 */
	modeEntries: boolean;
	/** 取得済みの行を手元で並べる画面(表)。 */
	sortsLocally: boolean;
}

/**
 * 並べ替えのメニューに出す基準。並べ替えられない画面では空にする。
 * Why: モーダル、ビュー、表で、並べ替えのボタンとメニューを出す条件を1つにそろえるため。
 */
export function paletteSortOptions(
	state: { route: PaletteRoute; mode: PaletteMode },
	{ modeEntries, sortsLocally }: PaletteSortContext,
): readonly PaletteSortKey[] {
	if (state.route.kind === "other") return [];
	if (modeEntries && state.route.kind === "home") return [];
	if (!isPaletteSortableMode(state.mode)) return [];
	if (!sortsLocally) return paletteSortKeys(state.mode);
	// 手元の並べ替えは取得済みの行だけを並べるので、検索の側で並べるモードには使わない。
	return isSearchSortedMode(state.mode) ? [] : TABLE_SORT_KEYS;
}

export function canSortPalette(
	state: { route: PaletteRoute; mode: PaletteMode },
	context: PaletteSortContext,
): boolean {
	return paletteSortOptions(state, context).length > 0;
}
