import type { PaletteMenu } from "src/ui/paletteMenu";
import {
	addCopyEntries,
	addFoldedCopyEntries,
	copyEntries,
	type CopyOperation,
} from "src/ui/copyOperations";
import { MENU_ACTIONS, type MenuAction } from "src/ui/menuActions";

export interface CopyablePaths {
	fileName?: string;
	relativePath?: string;
	absolutePath?: string;
}

function pathOperation(
	key: keyof CopyablePaths,
	action: MenuAction,
	multipleAction: MenuAction,
): CopyOperation<CopyablePaths> {
	return {
		action,
		multipleAction,
		available: (paths) => Boolean(paths[key]),
		value: (paths) => paths[key] ?? "",
	};
}

/** パスのコピー。ファイルの一覧すべてで、項目と並びと、クリップボードのエラーの扱いを同じに保つ。 */
const PATH_OPERATIONS: readonly CopyOperation<CopyablePaths>[] = [
	pathOperation("fileName", MENU_ACTIONS.copyFileName, MENU_ACTIONS.copyFileNames),
	pathOperation("relativePath", MENU_ACTIONS.copyRelativePath, MENU_ACTIONS.copyRelativePaths),
	pathOperation("absolutePath", MENU_ACTIONS.copyAbsolutePath, MENU_ACTIONS.copyAbsolutePaths),
];

/**
 * 選んだファイルのパスをコピーする項目を並べる。対象は1件でも複数件でもよく、複数件では改行で区切ってコピーする。
 * 先頭に区切り線を引く。コピーできるパスが1つもなければ何も出さない。
 */
export function addCopyPathMenuItems(menu: PaletteMenu, targets: readonly CopyablePaths[]): void {
	const entries = copyEntries(PATH_OPERATIONS, targets);
	if (!entries.length) return;
	menu.addSeparator();
	addCopyEntries(menu, entries);
}

/**
 * `addCopyPathMenuItems` の、サブメニューに畳む版。項目の多いメニューで使う。
 * 区切り線は引かないので、呼び出し側が、ほかの操作とのグループを決める。
 */
export function addCopyPathSubmenu(menu: PaletteMenu, targets: readonly CopyablePaths[]): void {
	addFoldedCopyEntries(menu, copyEntries(PATH_OPERATIONS, targets));
}
