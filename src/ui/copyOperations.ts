import { Notice, type Menu } from "obsidian";
import { addSubmenuAction, MENU_ACTIONS, withAction, type MenuAction } from "src/ui/menuActions";
import type { PaletteMenu } from "src/ui/paletteMenu";
import { logger } from "src/core/logger";
import { t } from "src/i18n";

/**
 * コピーの操作1つの定義。1件を選んだときも、複数件を選んだときも、この定義1つから項目を出す。
 * 複数件では、対象ごとの値を改行でつないで1回でコピーする。
 * 単数用と複数用の実装を別々に書かなくて済むよう、定義は「1つの対象から何をコピーするか」だけを持つ。
 */
export interface CopyOperation<T> {
	/** 1件を選んだときの項目。 */
	action: MenuAction;
	/** 2件以上を選んだときの項目。省くと action と同じ。 */
	multipleAction?: MenuAction;
	/**
	 * この対象からコピーできるか。省くと常にできる。
	 * メニューを組み立てるたびに呼ぶので、Git の読み取りのような重い処理は value に置く。
	 */
	available?: (target: T) => boolean;
	/**
	 * この対象からコピーする文字列。項目を選んだときにだけ呼ぶ。
	 * 失敗は例外で伝える。メッセージが通知に出て、何もコピーしない。
	 */
	value: (target: T) => string | Promise<string>;
}

/** メニューに出す項目1つ。畳むメニューと畳まないメニュー、PaletteMenu と Obsidian の Menu のどれでも、同じ項目を出せる。 */
export interface CopyEntry {
	action: MenuAction;
	run: () => void;
}

/**
 * 操作の定義と対象の一覧から、メニューに出す項目を作る。対象が1件でも複数件でも同じ呼び方で、
 * 項目の名前だけが件数で変わる。どの対象からもコピーできない操作は出さない。
 */
export function copyEntries<T>(
	operations: readonly CopyOperation<T>[],
	targets: readonly T[],
): CopyEntry[] {
	// Why: 項目を選ぶのはメニューを開いたあとなので、その間に呼び出し側の配列が変わっても影響しないよう写しを持つ。
	const snapshot = [...targets];
	if (snapshot.length === 0) return [];
	const multiple = snapshot.length > 1;
	return operations
		.filter(({ available }) => !available || snapshot.some(available))
		.map((operation) => ({
			action: (multiple && operation.multipleAction) || operation.action,
			run: () => void copyWithOperation(operation, snapshot),
		}));
}

/** 項目をそのまま並べる。区切り線は引かないので、呼び出し側が、ほかの操作とのグループを決める。 */
export function addCopyEntries(menu: PaletteMenu | Menu, entries: readonly CopyEntry[]): void {
	for (const { action, run } of entries)
		menu.addItem((item) => withAction(item, action).onClick(run));
}

/**
 * 2つ以上なら `submenu` のサブメニューに畳み、1つならそのまま出す。区切り線は引かない。
 * 既定のサブメニューは「パスをコピー」。パス以外もコピーするメニューは、自分の項目を渡す。
 */
export function addFoldedCopyEntries(
	menu: PaletteMenu | Menu,
	entries: readonly CopyEntry[],
	submenu: MenuAction = MENU_ACTIONS.copyPath,
): void {
	addCopyEntries(entries.length > 1 ? addSubmenuAction(menu, submenu) : menu, entries);
}

/** 値を取り出して改行でつなぎ、クリップボードへ入れる。値の取り出しが失敗したら、何もコピーせず理由を通知する。 */
async function copyWithOperation<T>(
	operation: CopyOperation<T>,
	targets: readonly T[],
): Promise<void> {
	const copyable = operation.available ? targets.filter(operation.available) : targets;
	let values: string[];
	try {
		const resolved = await Promise.all(
			copyable.map((target) => Promise.resolve(operation.value(target))),
		);
		values = [...new Set(resolved)];
	} catch (error) {
		new Notice(error instanceof Error ? error.message : String(error));
		return;
	}
	if (values.length === 0) return;
	await (targets.length > 1 ? copyPathListToClipboard(values) : copyPathToClipboard(values[0]));
}

export async function copyPathListToClipboard(values: readonly string[]): Promise<void> {
	try {
		await navigator.clipboard.writeText(values.join("\n"));
		new Notice(t("clipboard.copiedItems", { count: values.length }));
	} catch (error) {
		logger.error("Failed to copy the selected items", error);
		new Notice(t("clipboard.copyItemsFailed"));
	}
}

export async function copyPathToClipboard(value: string): Promise<void> {
	try {
		await navigator.clipboard.writeText(value);
		new Notice(t("clipboard.copiedPath"));
	} catch (error) {
		logger.error("Failed to copy the path", error);
		new Notice(t("clipboard.copyPathFailed"));
	}
}
