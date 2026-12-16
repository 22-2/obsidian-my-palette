import type { IconName } from "obsidian";
import { BOOKMARK_VIEWS, type BookmarkView } from "src/core/bookmarkView";
import { ICONS } from "src/core/icons";
import type { PaletteMode } from "src/core/results";
import type MyPalettePlugin from "src/main";
import { PanelChoice } from "src/ui/panelChoice";
import { t } from "src/i18n";

const BOOKMARK_VIEW_LABELS: Readonly<Record<BookmarkView, string>> = {
	flat: t("bookmark.view.flat"),
	tree: t("bookmark.view.tree"),
};

const BOOKMARK_VIEW_ICONS: Readonly<Record<BookmarkView, IconName>> = {
	flat: ICONS.list,
	tree: ICONS.listTree,
};

/**
 * ブックマークの表示形式。オプションのメニューで選ぶ。形式は設定に保存するので、どの画面も
 * 同じ形式で表示し、次に開いたときもその形式で始まる。
 */
export function createBookmarkViewChoice(
	plugin: MyPalettePlugin,
	onChange: () => void,
): PanelChoice<BookmarkView> {
	return new PanelChoice<BookmarkView>({
		id: "bookmark-view",
		label: t("bookmark.viewChoice.label"),
		items: BOOKMARK_VIEWS.map((view) => ({
			value: view,
			label: BOOKMARK_VIEW_LABELS[view],
			icon: BOOKMARK_VIEW_ICONS[view],
		})),
		value: plugin.settings.bookmark.view,
		onChange: (view) => {
			plugin.settings.bookmark.view = view;
			onChange();
			void plugin.saveSettings();
		},
	});
}

/** この選択肢はブックマークのモードでだけ表示する。ほかの画面が形式を変えているかもしれないため。 */
export function syncBookmarkViewChoice(
	choice: PanelChoice<BookmarkView> | undefined,
	mode: PaletteMode,
	view: BookmarkView,
): void {
	choice?.setHidden(mode !== "bookmark");
	choice?.set(view);
}
