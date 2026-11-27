import type { BookmarkEntry } from "src/core/bookmarkEntry";
import { Notice } from "obsidian";
import type MyPalettePlugin from "src/main";
import { resolveVaultFile } from "src/features/palette/actions/resultFile";
import type { BookmarkResult, PaletteResult } from "src/core/results";
import { ICONS } from "src/core/icons";
import {
	BookmarkGroupModal,
	BookmarkTitleModal,
} from "src/features/search/bookmark/BookmarkGroupModal";
import type { BookmarkGroupItem } from "src/features/search/bookmark/bookmarkGroupRows";
import {
	addFileBookmarks,
	canEditBookmarks,
	countNestedBookmarks,
	createBookmarkGroup,
	getBookmarksInstance,
	moveBookmarks,
	removeBookmarks,
	setBookmarkTitle,
} from "src/features/search/bookmark/bookmarks";
import type { PaletteMenu } from "src/ui/paletteMenu";
import { MENU_ACTIONS, withAction } from "src/ui/menuActions";
import { countLabel } from "src/core/countLabel";
import { openConfirmPalette } from "src/ui/confirmPalette";
import { t } from "src/i18n";

interface BookmarkMenuOptions {
	menu: PaletteMenu;
	plugin: MyPalettePlugin;
	/** クリックされた結果。一括のメニューでは、選択されたすべての結果。 */
	results: readonly PaletteResult[];
	/** 検索をやり直し、名前の変更・移動・削除を反映した状態を表示する。 */
	onBookmarksChanged?: () => void;
	/** 別のモードからファイルをブックマークしたら、モーダルのパレットを閉じる。 */
	onNoteActionDone?: () => void;
}

/** ピン留めを切り替えられる、鍵を持つブックマークの行。 */
function pinnableBookmarks(results: readonly PaletteResult[]): BookmarkResult[] {
	return results.filter(
		(result): result is BookmarkResult =>
			result.mode === "bookmark" && result.pinKey !== undefined,
	);
}

function bookmarkEntries(results: readonly PaletteResult[]): BookmarkEntry[] {
	return results.flatMap((result) =>
		result.mode === "bookmark" && result.entry ? [result.entry] : [],
	);
}

/** 通知に移動先の名前を出す。グループの完全なパス、または最上位。 */
function destinationName(chosen: BookmarkGroupItem): string {
	switch (chosen.target.kind) {
		case "top":
			return t("bookmark.topLevel");
		case "group":
			return chosen.description ?? chosen.label;
		case "new":
			return chosen.target.title;
	}
}

/**
 * ブックマークプラグインの操作を、結果のメニューに加える。ブックマークのモードの結果は、
 * 名前を変えたり、別のグループへ移したり、削除したりできる。ほかのモードのファイルは、ブックマークに追加できる。
 * コアのブックマークプラグインが無効なら、何も加えない。
 */
export function addBookmarkMenuItems({
	menu,
	plugin,
	results,
	onBookmarksChanged,
	onNoteActionDone,
}: BookmarkMenuOptions): void {
	const { app } = plugin;
	const instance = getBookmarksInstance(app);
	if (!canEditBookmarks(instance)) return;

	const entries = bookmarkEntries(results);
	if (entries.length > 0) {
		if (entries.length === 1) {
			const [entry] = entries;
			menu.addItem((item) =>
				withAction(item, MENU_ACTIONS.renameBookmark).onClick(() => {
					const modal = new BookmarkTitleModal(app, entry, (title) => {
						setBookmarkTitle(instance, entry, title);
						onBookmarksChanged?.();
					});
					modal.open();
					// Why: 現在のタイトルを選択しておき、入力すると置き換わるようにする。
					modal.inputEl.select();
				}),
			);
		}
		const pinnable = pinnableBookmarks(results);
		if (pinnable.length > 0) {
			// Why: すべてピン留め済みのときだけ解除にする。混ざっていれば、まだのものをまとめてピン留めする。
			const allPinned = pinnable.every(({ pinned }) => pinned);
			menu.addItem((item) =>
				item
					.setTitle(t(allPinned ? "bookmark.unpin" : "bookmark.pin"))
					.setIcon(allPinned ? ICONS.unpin : ICONS.pin)
					.onClick(() => {
						plugin.bookmarkPins.toggle(pinnable.flatMap(({ pinKey }) => pinKey ?? []));
						onBookmarksChanged?.();
					}),
			);
		}
		menu.addItem((item) =>
			withAction(item, MENU_ACTIONS.moveToBookmarkGroup).onClick(() =>
				new BookmarkGroupModal(app, instance, {
					placeholder: t("bookmark.placeholder.groups"),
					footerText: t("bookmark.footer.moving", {
						what: countLabel(entries.length, "ブックマーク"),
					}),
					createGroup: (title) => createBookmarkGroup(instance, title),
					onChoose: (parent, chosen) => {
						const moved = moveBookmarks(instance, entries, parent);
						const name = destinationName(chosen);
						new Notice(
							moved > 0
								? t("bookmark.moved", {
										what: countLabel(moved, "ブックマーク"),
										name,
									})
								: t("bookmark.alreadyIn", { name }),
						);
						onBookmarksChanged?.();
					},
				}).open(),
			),
		);
		menu.addItem((item) =>
			withAction(item, MENU_ACTIONS.removeFromBookmarks).onClick(() => {
				const remove = (): void => {
					const removed = removeBookmarks(instance, entries);
					new Notice(
						t("bookmark.removed", { what: countLabel(removed, "ブックマーク") }),
					);
					onBookmarksChanged?.();
				};
				// Why: 中身のあるグループは、削除すると中のブックマークもまとめて消えるので、先に確かめる。
				const nested = countNestedBookmarks(entries);
				if (nested === 0) {
					remove();
					return;
				}
				openConfirmPalette(app, {
					title: t("bookmark.removeGroup.confirm.title"),
					paragraphs: [t("bookmark.removeGroup.confirm.body", { count: nested })],
					action: t("bookmark.removeGroup.confirm.action"),
					allowDoubleClick: true,
					onConfirm: remove,
				});
			}),
		);
		return;
	}

	const paths = [
		...new Set(results.flatMap((result) => resolveVaultFile(app, result)?.path ?? [])),
	];
	if (paths.length === 0) return;
	menu.addItem((item) =>
		withAction(item, MENU_ACTIONS.addToBookmarks).onClick(() =>
			new BookmarkGroupModal(app, instance, {
				placeholder: t("bookmark.placeholder.groups"),
				footerText:
					paths.length === 1
						? t("bookmark.footer.bookmarkingOne", { path: paths[0] })
						: t("bookmark.footer.bookmarking", {
								what: countLabel(paths.length, "ファイル"),
							}),
				createGroup: (title) => createBookmarkGroup(instance, title),
				onChoose: (parent, chosen) => {
					const { added, skipped } = addFileBookmarks(instance, paths, parent);
					const name = destinationName(chosen);
					new Notice(
						added > 0
							? t("bookmark.added", { what: countLabel(added, "ファイル"), name }) +
									(skipped > 0 ? t("bookmark.skipped", { count: skipped }) : "")
							: t("bookmark.alreadyBookmarked", { name }),
					);
					if (added > 0) onNoteActionDone?.();
				},
			}).open(),
		),
	);
}
