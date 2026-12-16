import { Notice, type App } from "obsidian";
import { ICONS } from "src/core/icons";
import type { SavedSearch, SavedSearchState } from "src/core/savedSearches";
import { logger } from "src/core/logger";
import { t } from "src/i18n";
import type MyPalettePlugin from "src/main";
import { addMenuAction, MENU_ACTIONS } from "src/ui/menuActions";
import type { PaletteMenu } from "src/ui/paletteMenu";
import { openSelectionModal, type SelectionItem } from "src/ui/selectionModal";

function openSavedSearchName(
	app: App,
	initialInput: string,
	rename: boolean,
	save: (name: string) => Promise<void>,
): void {
	openSelectionModal<SelectionItem & { value: string }>(
		{
			placeholder: t("savedSearches.name"),
			initialInput,
			search: (input) => {
				const name = input.trim();
				if (!name) return [];
				return [
					{
						label: t(rename ? "savedSearches.rename" : "savedSearches.saveAs", {
							name,
						}),
						icon: rename ? ICONS.rename : ICONS.saveSearch,
						value: name,
					},
				];
			},
		},
		app,
		({ value }) => changeSavedSearch(() => save(value)),
	);
}

async function changeSavedSearch(operation: () => Promise<void>): Promise<void> {
	try {
		await operation();
	} catch (error) {
		logger.error("保存した検索の変更に失敗しました", error);
		new Notice(t("savedSearches.failed"));
	}
}

export function addSaveSearchAction(
	menu: PaletteMenu,
	plugin: MyPalettePlugin,
	state?: SavedSearchState,
): void {
	if (!state || !plugin.settings.modes["saved-searches"].enabled) return;
	menu.addItem((item) =>
		item
			.setTitle(t("savedSearches.save"))
			.setIcon(ICONS.saveSearch)
			.onClick(() =>
				openSavedSearchName(plugin.app, state.query.trim(), false, async (name) => {
					await plugin.savedSearches.add(name, state);
					new Notice(t("savedSearches.saved", { name }));
				}),
			),
	);
}

export function addSavedSearchResultActions(
	menu: PaletteMenu,
	plugin: MyPalettePlugin,
	search: SavedSearch,
	open: () => void,
): void {
	addMenuAction(menu, MENU_ACTIONS.open, open);
	addMenuAction(menu, MENU_ACTIONS.rename, () =>
		openSavedSearchName(plugin.app, search.name, true, (name) =>
			plugin.savedSearches.rename(search.id, name),
		),
	);
	menu.addItem((item) =>
		item
			.setTitle(t("savedSearches.remove"))
			.setIcon(ICONS.delete)
			.onClick(() => void changeSavedSearch(() => plugin.savedSearches.remove(search.id))),
	);
}
