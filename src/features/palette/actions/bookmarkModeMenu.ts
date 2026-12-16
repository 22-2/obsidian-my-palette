import { Notice, type App, type TFile } from "obsidian";
import type MyPalettePlugin from "src/main";
import type { PaletteMenu } from "src/ui/paletteMenu";
import { addMenuAction, addSubmenuAction, MENU_ACTIONS } from "src/ui/menuActions";
import { copyPathListToClipboard } from "src/ui/copyOperations";
import { countLabel } from "src/core/countLabel";
import { getBaseViewFilePaths } from "src/platform/obsidianInternals";
import { BookmarkGroupNameModal } from "src/features/search/bookmark/BookmarkGroupModal";
import {
	BOOKMARK_PATH_SEPARATOR,
	addFileBookmarks,
	canEditBookmarks,
	createBookmarkGroupIn,
	getBookmarksInstance,
} from "src/features/search/bookmark/bookmarks";
import {
	bookmarkFilePaths,
	bookmarkGroupAt,
	bookmarkGroupTitles,
	bookmarkListAt,
	type BookmarkGroupPath,
} from "src/features/search/bookmark/bookmarkTree";
import { t } from "src/i18n";

interface BookmarkModeMenuOptions {
	menu: PaletteMenu;
	plugin: MyPalettePlugin;
	/** 表示しているグループへのインデックスのパス。最上位なら空。追加や作成は、そのグループへ行う。 */
	groupPath: BookmarkGroupPath;
	/** 追加や作成のあとに検索をやり直し、新しい状態を表示する。 */
	onBookmarksChanged: () => void;
	/** 新しいノートを開くなど、モーダルのパレットを閉じたい操作のあとに呼ぶ。 */
	onNoteActionDone?: () => void;
}

/** 重複しない「無題」のノートを、ユーザーの新規ノートの保存先に作る。 */
async function createUntitledNote(app: App): Promise<TFile> {
	const folder = app.fileManager.getNewFileParent(app.workspace.getActiveFile()?.path ?? "");
	const prefix = folder.isRoot() ? "" : `${folder.path}/`;
	const name = t("bookmark.newNoteName");
	for (let count = 0; ; count++) {
		const path = `${prefix}${count === 0 ? name : `${name} ${count}`}.md`;
		if (!app.vault.getAbstractFileByPath(path)) return app.vault.create(path, "");
	}
}

/**
 * ブックマークのモードの画面に働く操作を、オプションのメニューに加える。いま見ているグループ
 * (ツリービューで入ったグループ、なければ最上位)へ、ファイルを追加し、グループを作り、
 * 中のファイルのパスをコピーできる。コアのブックマークプラグインが無効なら、何も加えない。
 */
export function addBookmarkModeMenuItems({
	menu,
	plugin,
	groupPath,
	onBookmarksChanged,
	onNoteActionDone,
}: BookmarkModeMenuOptions): void {
	const { app } = plugin;
	const instance = getBookmarksInstance(app);
	if (!canEditBookmarks(instance)) return;
	const items = instance.items ?? [];
	const list = bookmarkListAt(items, groupPath);
	const titles = bookmarkGroupTitles(items, groupPath);
	// グループが検索のあとに移動・削除されていたら、追加先がないので何も出さない。
	if (!list || !titles) return;
	const parent = bookmarkGroupAt(items, groupPath);
	const destination = titles.length
		? titles.join(BOOKMARK_PATH_SEPARATOR)
		: t("bookmark.topLevel");

	const addPaths = (paths: readonly string[]): void => {
		const { added, skipped } = addFileBookmarks(instance, paths, parent);
		new Notice(
			added > 0
				? t("bookmark.added", { what: countLabel(added, "ファイル"), name: destination }) +
						(skipped > 0 ? t("bookmark.skipped", { count: skipped }) : "")
				: t("bookmark.alreadyBookmarked", { name: destination }),
		);
		if (added > 0) onBookmarksChanged();
	};

	menu.addSeparator();
	const addMenu = addSubmenuAction(menu, MENU_ACTIONS.bookmarkAdd);
	addMenuAction(addMenu, MENU_ACTIONS.bookmarkAddActive, () => {
		const active = app.workspace.getActiveFile();
		if (!active) {
			new Notice(t("bookmark.noActiveFile"));
			return;
		}
		addPaths([active.path]);
	});
	addMenuAction(addMenu, MENU_ACTIONS.bookmarkCreateNote, () => {
		void (async () => {
			try {
				const file = await createUntitledNote(app);
				addPaths([file.path]);
				await app.workspace.getLeaf("tab").openFile(file);
				onNoteActionDone?.();
			} catch {
				new Notice(t("bookmark.createNoteFailed"));
			}
		})();
	});
	addMenuAction(addMenu, MENU_ACTIONS.bookmarkAddBase, () => {
		const paths = getBaseViewFilePaths(app) ?? [];
		if (paths.length === 0) {
			new Notice(t("bookmark.noBaseFiles"));
			return;
		}
		addPaths(paths);
	});
	addMenuAction(menu, MENU_ACTIONS.newBookmarkGroup, () =>
		new BookmarkGroupNameModal(app, destination, (title) => {
			const { created } = createBookmarkGroupIn(instance, parent, title);
			new Notice(t(created ? "bookmark.groupCreated" : "bookmark.groupExists", { title }));
			if (created) onBookmarksChanged();
		}).open(),
	);
	const paths = bookmarkFilePaths(list);
	if (paths.length > 0)
		addMenuAction(
			menu,
			MENU_ACTIONS.copyBookmarkPaths,
			() => void copyPathListToClipboard(paths),
		);
}
