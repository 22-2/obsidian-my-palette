import type {
	PaletteNavigationFrame,
	PaletteRoute,
} from "src/features/palette/PaletteSearchSession";
import type { ReturnToHomeSeconds } from "src/core/settingsModel";

/** 閉じられたパレットが、次の「ホームを開く」のために残す状態。メモリ上にだけ保持する。 */
export interface PaletteRestoreState {
	/** モードの検索語、または Home の入力。 */
	input: string;
	route: PaletteRoute;
	navigation?: readonly PaletteNavigationFrame[];
	includeIgnored: boolean;
	activeIndex: number;
	scrollTop: number;
	activeOffset?: number;
	/** 選ばれていた結果の ID。並べ替えで位置が変わっても、同じ結果を選び直すために使う。 */
	id?: string;
}

/**
 * `closedAt` に閉じられたパレットを、`now` に復元してよいかどうか。許される秒数の
 * ちょうど前に閉じられたパレットは、まだ復元する。0 なら決して復元しない。
 */
export function shouldRestore(
	closedAt: number,
	now: number,
	seconds: ReturnToHomeSeconds,
): boolean {
	return seconds > 0 && now - closedAt <= seconds * 1000;
}
