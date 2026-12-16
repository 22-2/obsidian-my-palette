import type { App } from "obsidian";
import { Notice } from "obsidian";
import type { PaletteMenu } from "src/ui/paletteMenu";
import type MyPalettePlugin from "src/main";
import type { MocInsertionContext } from "src/features/moc-relateds/mocInsertion";
import {
	addMocInsertionMenuItem,
	addMocInsertionMenuItems,
} from "src/features/moc-relateds/mocInsertion";
import { isAuditResult, populateAuditMenu } from "src/features/palette/actions/auditMenu";
import { addBookmarkMenuItems } from "src/features/palette/actions/bookmarkMenu";
import { addSavedSearchResultActions } from "src/features/palette/actions/savedSearchMenu";
import { addBulkRenameMenuItem } from "src/features/palette/actions/bulkRenameMenu";
import { addCanvasInsertMenuItem } from "src/features/palette/actions/canvasInsertMenu";
import { addFileDeleteMenuItem } from "src/features/palette/actions/fileDeleteMenu";
import { addPropertyEditMenuItem } from "src/features/palette/actions/propertyEditMenu";
import { addSelectionHeader } from "src/features/palette/actions/selectionHeader";
import { addFileMoveMenuItem } from "src/features/palette/actions/fileMoveMenu";
import { addMergeMenuItem } from "src/features/palette/actions/mergeMenu";
import { isTabResult, populateTabMenu } from "src/features/palette/actions/tabMenu";
import type { ActionKind } from "src/features/palette/resultActions";
import { getCopyablePaths, isCopyablePaletteResult } from "src/features/palette/resultPresentation";
import {
	isBookmarkGroupResult,
	isGitFileResult,
	isPropertyKeyResult,
	type PaletteResult,
} from "src/core/results";
import {
	getResultAbsolutePath,
	isDesktopApp,
	isFolderResult,
	openInExternalEditor,
	showInSystemExplorer,
} from "src/platform/externalOpen";
import { getTerminalDirectory, openDirectoryInTerminal } from "src/platform/terminal";
import { copyPathToClipboard } from "src/ui/copyOperations";
import { addCopyPathSubmenu } from "src/ui/pathClipboard";
import { addTagInsertionMenuItems } from "src/features/tags/tagInsertionMenu";
import { populateTagMenu } from "src/features/tags/tagMenu";
import { populatePropertyMenu } from "src/features/properties/propertyMenu";
import { populateGitFileMenu } from "src/features/git/gitUi";
import { openPluginSettings } from "src/features/search/plugin/pluginSettings";
import { logger } from "src/core/logger";
import { t, type MessageKey } from "src/i18n";
import { ICONS } from "src/core/icons";
import { homeItemId } from "src/features/palette/homeItems";
import {
	addExternalAppMenuItems,
	addMenuAction,
	addOpenMenuItems,
	MENU_ACTIONS,
	withAction,
} from "src/ui/menuActions";

interface PaletteResultMenuOptions {
	app: App;
	plugin: MyPalettePlugin;
	menu: PaletteMenu;
	result: PaletteResult;
	selectedItems: PaletteResult[];
	activate: (action: ActionKind, result: PaletteResult) => void | Promise<void>;
	/** 複数選択の「開く」。選んだ結果を、それぞれ新しいタブで開く。 */
	openSelected: (results: PaletteResult[]) => void | Promise<void>;
	openInBackground: (result: PaletteResult) => void | Promise<void>;
	openInMainWindow?: (result: PaletteResult) => void | Promise<void>;
	applySearchHistory: (result: Extract<PaletteResult, { mode: "search-history" }>) => void;
	/** 独自のモーダルを開く、またはノートを編集する操作の前に、モーダルのパレットを閉じられるようにする。 */
	onNoteActionSelected?: () => void;
	/**
	 * 独自のセレクター(タグ、移動、名前の変更)を開く操作が終わったら、モーダルのパレットを閉じる。
	 * パレットは下で開いたままになるので、キャンセルすると元に戻る。
	 */
	onNoteActionDone?: () => void;
	getMocContext?: () => MocInsertionContext;
	/** タブまたはブックマークの操作で一覧の結果が変わったあと、検索をやり直す。 */
	onResultsChanged?: () => void;
	isHome?: boolean;
}

/** コマンドの名前や ID をクリップボードへ入れ、コピーした内容を通知する。 */
async function copyCommandText(value: string, copiedKey: MessageKey): Promise<void> {
	try {
		await navigator.clipboard.writeText(value);
		new Notice(t(copiedKey));
	} catch (error) {
		logger.error("Failed to copy the command text", error);
		new Notice(t("clipboard.copyPathFailed"));
	}
}
/** モーダルと常駐のパレットの両方が使う、結果のメニューを組み立てる。 */
export function populatePaletteResultMenu({
	app,
	plugin,
	menu,
	result,
	selectedItems,
	activate,
	openSelected,
	openInBackground,
	openInMainWindow,
	applySearchHistory,
	onNoteActionSelected,
	onNoteActionDone,
	getMocContext,
	onResultsChanged,
	isHome,
}: PaletteResultMenuOptions): void {
	// Why: 開いているメニューで入力すると、そうしないとパレットの検索欄に入ってしまうため。
	menu.enableFilter(app);
	const homeId = isHome && selectedItems.length <= 1 ? homeItemId(result) : undefined;
	if (homeId && plugin.homeItems) {
		const pins = plugin.homeItems.pinned;
		const index = pins.indexOf(homeId);
		menu.addItem((item) =>
			item
				.setTitle(t(index < 0 ? "home.pin" : "home.unpin"))
				.setIcon(index < 0 ? ICONS.pin : ICONS.unpin)
				.onClick(() => {
					plugin.homeItems.togglePin(homeId);
					onResultsChanged?.();
				}),
		);
		if (index >= 0) {
			if (index > 0)
				menu.addItem((item) =>
					item
						.setTitle(t("home.moveUp"))
						.setIcon(ICONS.moveUp)
						.onClick(() => {
							plugin.homeItems.movePin(homeId, -1);
							onResultsChanged?.();
						}),
				);
			if (index < pins.length - 1)
				menu.addItem((item) =>
					item
						.setTitle(t("home.moveDown"))
						.setIcon(ICONS.moveDown)
						.onClick(() => {
							plugin.homeItems.movePin(homeId, 1);
							onResultsChanged?.();
						}),
				);
		}
		menu.addSeparator();
	}
	// タブの結果は独自のメニューを持つ。1回の検索は1つのモードの結果しか作らないので、
	// 種類の混ざった選択は起こらない。
	const targets = selectedItems.length > 1 ? selectedItems : [result];
	if (result.mode === "saved-search") {
		addSavedSearchResultActions(
			menu,
			plugin,
			result.search,
			() => void activate("primary", result),
		);
		return;
	}
	if (isBookmarkGroupResult(result)) {
		// Why: グループにはファイルの操作が無い。中へ入る操作と、ブックマークの名前変更・移動・削除だけを出す。
		addMenuAction(menu, MENU_ACTIONS.open, () => void activate("primary", result));
		menu.addSeparator();
		addBookmarkMenuItems({
			menu,
			plugin,
			results: targets,
			onBookmarksChanged: onResultsChanged,
			onNoteActionDone,
		});
		return;
	}
	if (targets.every(isTabResult)) {
		populateTabMenu({
			app,
			plugin,
			menu,
			tabs: targets,
			activate,
			onTabsChanged: onResultsChanged ?? (() => {}),
			onNoteActionDone,
		});
		return;
	}
	if (targets.every(isAuditResult)) {
		populateAuditMenu({
			app,
			plugin,
			menu,
			results: targets,
			activate,
			onNoteActionSelected,
			onResultsChanged,
		});
		return;
	}
	if (targets.every((item) => item.mode === "tag")) {
		populateTagMenu({
			app,
			plugin,
			menu,
			tags: targets,
			activate,
			onNoteActionDone,
		});
		return;
	}
	if (targets.every(isGitFileResult)) {
		addSelectionHeader(menu, targets.length);
		populateGitFileMenu(
			menu,
			plugin,
			targets,
			(file) => void activate("primary", file),
			onNoteActionDone,
		);
		return;
	}
	const selectedPaths = selectedItems
		.filter(isCopyablePaletteResult)
		.map((item) => getCopyablePaths(app, item))
		.filter(({ fileName, relativePath, absolutePath }) =>
			Boolean(fileName || relativePath || absolutePath),
		);
	if (selectedPaths.length > 1) {
		// Why: 複数選択には移動の操作に使える結果が1つもないので、
		// 選んだすべてのパスやノートに働く操作を出す。
		// グループは、単一の結果のメニューと同じ並び(コピー、編集、危険な操作)にする。
		addSelectionHeader(menu, selectedItems.length);
		// Why: 単一の結果のメニューと同じく、開く操作を最初のグループに置く。
		// 複数を同時に置き換えるタブはないので、選んだものを新しいタブで開く。
		addMenuAction(menu, MENU_ACTIONS.open, () => void openSelected(selectedItems));
		menu.addSeparator();
		addCopyPathSubmenu(menu, selectedPaths);
		menu.addSeparator();
		addFileMoveMenuItem(menu, plugin, selectedItems, onNoteActionDone);
		addBulkRenameMenuItem(menu, plugin, selectedItems, onNoteActionDone);
		addPropertyEditMenuItem(menu, plugin, selectedItems, onNoteActionSelected);
		addTagInsertionMenuItems(menu, plugin, selectedItems, onNoteActionDone);
		addMocInsertionMenuItems(menu, plugin, selectedItems, onNoteActionSelected, getMocContext);
		addCanvasInsertMenuItem(app, menu, selectedItems, onNoteActionSelected);
		addBookmarkMenuItems({
			menu,
			plugin,
			results: selectedItems,
			onBookmarksChanged: onResultsChanged,
			onNoteActionDone,
		});
		menu.addSeparator();
		// Why: 統合は統合元をゴミ箱に移すので、削除と同じ危険な操作のグループに置く。削除は最後。
		addMergeMenuItem(menu, plugin, selectedItems, onNoteActionDone);
		addFileDeleteMenuItem(app, menu, selectedItems, onResultsChanged);
		return;
	}

	if (result.mode === "search-history") {
		addMenuAction(menu, MENU_ACTIONS.useSearch, () => applySearchHistory(result));
		return;
	}
	if (result.mode === "mode-entry") {
		if (!result.unavailable)
			addMenuAction(menu, MENU_ACTIONS.enterMode, () => void activate("primary", result));
		if (result.modeId === "other") return;
		const modeId = result.modeId;
		if (!result.unavailable) menu.addSeparator();
		addMenuAction(menu, MENU_ACTIONS.hideMode, () => {
			plugin.settings.modes[modeId].enabled = false;
			void plugin.saveSettings().then(() => onResultsChanged?.());
		});
		return;
	}
	if (result.mode === "property") {
		// 値のページの行は Enter で付け外しするだけなので、メニューに出す操作はない。
		if (!isPropertyKeyResult(result)) return;
		populatePropertyMenu(
			menu,
			plugin,
			result,
			() => void activate("primary", result),
			onNoteActionSelected,
		);
		return;
	}
	if (result.mode === "command") {
		menu.addItem((item) => {
			withAction(item, MENU_ACTIONS.runCommand).onClick(
				() => void activate("primary", result),
			);
		});
		menu.addSeparator();
		menu.addItem((item) =>
			item
				.setTitle(t("menu.copyCommandName"))
				.setIcon("copy")
				.setAccessKey("N")
				.onClick(() => void copyCommandText(result.primary, "menu.commandNameCopied")),
		);
		menu.addItem((item) =>
			item
				.setTitle(t("menu.copyCommandId"))
				.setIcon("copy")
				.setAccessKey("C")
				.onClick(() => void copyCommandText(result.commandId, "menu.commandIdCopied")),
		);
		return;
	}
	if (result.mode === "git" && result.kind === "commit") {
		menu.addItem((item) =>
			item
				.setTitle(t("git.openChanges"))
				.setIcon("git-commit-horizontal")
				.onClick(() => void activate("primary", result)),
		);
		menu.addItem((item) =>
			item
				.setTitle(t("git.copyHash"))
				.setIcon("copy")
				.onClick(() => void copyPathToClipboard(result.hash)),
		);
		return;
	}

	/** ターミナルを開き、失敗を報告する。パレットは閉じない。 */
	const openTerminal = (absolutePath: string, isFolder: boolean): void => {
		onNoteActionSelected?.();
		void openDirectoryInTerminal(getTerminalDirectory(absolutePath, isFolder)).then((error) => {
			if (error) new Notice(error);
		});
	};

	if (result.mode === "plugin" || result.mode === "snippet") {
		// Why: プラグインのフォルダーとスニペットのファイルには Obsidian のビューがないので、リーフの
		// 移動とノートの操作(MOC、タグ)を飛ばし、外部で開く操作だけを出す。
		// プラグインは、設定タブがあればそれも出す。
		const externalPath = isDesktopApp() ? getResultAbsolutePath(app, result) : undefined;
		const externalFolder = isFolderResult(result);
		addExternalAppMenuItems(menu, {
			openInExternalEditor: () => void activate("primary", result),
			...(externalPath
				? {
						showInSystemExplorer: () => {
							onNoteActionSelected?.();
							showInSystemExplorer(externalPath, externalFolder);
						},
						openInTerminal: () => openTerminal(externalPath, externalFolder),
					}
				: {}),
		});
		if (result.mode === "plugin" && result.hasSettings) {
			const pluginId = result.pluginId;
			addMenuAction(menu, MENU_ACTIONS.openPluginSettings, () => {
				onNoteActionSelected?.();
				openPluginSettings(app, pluginId);
			});
		}
		menu.addSeparator();
		addCopyPathSubmenu(menu, [getCopyablePaths(app, result)]);
		return;
	}

	const paths = getCopyablePaths(app, result);
	addOpenMenuItems(menu, {
		open: () => void activate("primary", result),
		// Why: この操作を出すのはポップアウトのホストだけ。通常のパレットはすでにメインウィンドウで開いており、
		// 余分な移動のコマンドを出すべきではない。
		...(openInMainWindow ? { openInMainWindow: () => void openInMainWindow(result) } : {}),
		openInBackground: () => void openInBackground(result),
		openSideBySide: () => void activate("vertical", result),
		openBelow: () => void activate("horizontal", result),
	});
	// Why: グループは、上ほど安全で、下ほど取り消しにくい並びにする。
	// 開く / 外へ渡す(外部アプリ、パスのコピー) / ノートの編集 / 危険な操作(統合、削除)。
	// 区切り線を各ヘルパーに任せず、ここで引く。そうしないと、項目を動かすたびにヘルパーの中を触ることになる。
	// 区切り線は、前に項目がないと引かれないので、空になったグループがあっても余らない。
	menu.addSeparator();
	const absolutePath = isDesktopApp() ? getResultAbsolutePath(app, result) : undefined;
	if (absolutePath) {
		// Why: 外部アプリの操作は、Everything だけでなくすべてのファイルの結果に働く。
		// 「システムのエクスプローラーで表示」は、以前の Everything だけの「ファイルエクスプローラーで表示」を統一したもの。
		// これは Obsidian のファイルエクスプローラーと混同されていた。
		const isFolder = isFolderResult(result);
		addExternalAppMenuItems(menu, {
			openInExternalEditor: () => {
				onNoteActionSelected?.();
				void openInExternalEditor(absolutePath);
			},
			showInSystemExplorer: () => {
				onNoteActionSelected?.();
				showInSystemExplorer(absolutePath, isFolder);
			},
			openInTerminal: () => openTerminal(absolutePath, isFolder),
		});
	}
	addCopyPathSubmenu(menu, [paths]);
	menu.addSeparator();
	addFileMoveMenuItem(menu, plugin, [result], onNoteActionDone);
	addBulkRenameMenuItem(menu, plugin, [result], onNoteActionDone);
	addPropertyEditMenuItem(menu, plugin, [result], onNoteActionSelected);
	addTagInsertionMenuItems(menu, plugin, [result], onNoteActionDone);
	// Why: MOC への挿入は複数のノートを書き換えるので、移動やコピーなど書き換えない操作の後に置く。
	// 両方のパレットの外枠で、そうなるようにする。
	addMocInsertionMenuItem(menu, plugin, result, onNoteActionSelected, getMocContext);
	addCanvasInsertMenuItem(app, menu, [result], onNoteActionSelected);
	// Why: 検索のブックマークの選択にはパスがないので、この1結果のメニューに届く。
	// ブックマークの操作は、選んだすべてのブックマークに引き続き働く。
	addBookmarkMenuItems({
		menu,
		plugin,
		results: targets,
		onBookmarksChanged: onResultsChanged,
		onNoteActionDone,
	});
	menu.addSeparator();
	// Why: 統合は統合元をゴミ箱に移すので、削除と同じ危険な操作のグループに置く。削除は最後。
	addMergeMenuItem(menu, plugin, [result], onNoteActionDone);
	addFileDeleteMenuItem(app, menu, [result], onResultsChanged);
}
