import type { SearchHistoryCategory } from "src/core/searchHistoryTypes";
import { Notice, setIcon } from "obsidian";
import { PaletteMenu, type PaletteMenuItem } from "src/ui/paletteMenu";
import { markKeyboardMenuEvent, showMenuAtEvent } from "src/ui/menus";
import type MyPalettePlugin from "src/main";
import type { PaletteResult } from "src/core/results";
import type { PaletteSurface } from "src/core/settingsModel";
import { PaletteHelpModal } from "src/ui/paletteHelpModal";
import { availableModes } from "src/core/modes";
import { SearchHistorySuggest } from "src/ui/searchHistorySuggest";
import { DEFAULT_HOTKEYS, formatHotkey, matchesHotkey } from "src/core/hotkeys";
import type { MenuChoice } from "src/ui/panelChoice";
import type { PanelSwitch } from "src/ui/panelSwitch";
import { MENU_ACTIONS, withAction } from "src/ui/menuActions";
import { ICONS } from "src/core/icons";
import { t } from "src/i18n";
import {
	defaultSortDirection,
	PALETTE_SORT_KEYS,
	type PaletteSort,
	type PaletteSortKey,
} from "src/core/paletteSorting";

interface PaletteHistoryContext {
	query: string;
	category: SearchHistoryCategory;
	includeIgnored: boolean;
}

export type PaletteControlsPlugin = Pick<
	MyPalettePlugin,
	| "app"
	| "settings"
	| "integrationAvailability"
	| "paletteDisplaySettings"
	| "getSearchHistorySuggestions"
	| "clearSearchHistoryCategories"
	| "openConfirm"
	| "openSettings"
	| "saveSettings"
>;

interface PaletteHistoryControlsOptions {
	plugin: PaletteControlsPlugin;
	openSettings: () => void;
	surface: PaletteSurface;
	/** 「検索履歴を消去」が削除するカテゴリ。パレット自身のもの、またはセレクターの1つ。 */
	historyCategories: readonly SearchHistoryCategory[];
	inputEl: HTMLInputElement;
	containerEl: HTMLElement;
	hostEl: HTMLElement;
	getContext: (input: string) => PaletteHistoryContext;
	apply: (result: Extract<PaletteResult, { mode: "search-history" }>) => void;
	/** 現在の検索をサイドバーのペインへ移せるのは、モーダルのホストだけ。 */
	moveToSidebar?: () => void;
	moveToCenter?: () => void;
	/** セレクターのホストは、自分の候補に働く操作だけを渡す。 */
	populateActions?: (menu: PaletteMenu, event: MouseEvent) => void;
	showHelp?: () => void;
	focusInput?: () => void;
	/** ホストのフッターのスイッチ。メニューを開くたびに読み、メニューからも切り替えられるようにする。 */
	getSwitches?: () => readonly PanelSwitch[];
	/** スイッチの上に並べる、1つだけ選ぶオプション。それぞれ独自の見出しを持つ。 */
	getChoices?: () => readonly MenuChoice[];
	/**
	 * メニューに「検索の一致を強調」を出すかどうか。既定は on。パレットは off にする。
	 * この設定はセレクター向けで、変更できるのはそのメニューだけだから。
	 */
	showHighlightOption?: boolean;
	/** メニューにファイル検索の切り替えを出すかどうか。既定は出さない。パレット本体だけが出す。 */
	showFileSearchOptions?: boolean;
	/** ファイル関連モードがメニューに出せる並べ替え項目。未指定ならメニューを提供しない。 */
	getSortOptions?: () => readonly PaletteSortKey[];
	getSorting?: () => PaletteSort | undefined;
	setSorting?: (sorting?: PaletteSort) => void;
}

/**
 * ファイル検索の設定を切り替える項目。切り替えを増やすときは、ここに1行足す。
 * `leading` は除外ファイルのスイッチより前に、`trailing` は後ろに並べる。
 */
const FILE_SEARCH_TOGGLES = [
	{ key: "foldKana", action: MENU_ACTIONS.foldKana, placement: "leading" },
	{ key: "openableFilesOnly", action: MENU_ACTIONS.openableFilesOnly, placement: "trailing" },
] as const;

type FileSearchToggle = (typeof FILE_SEARCH_TOGGLES)[number];

const SORT_LABELS: Record<PaletteSortKey, string> = {
	name: t("sorting.name"),
	path: t("sorting.path"),
	modified: t("sorting.modified"),
	created: t("sorting.created"),
	recent: t("sorting.recent"),
	prior: t("sorting.prior"),
};

/** 両方のパレットの外枠で共有する、検索履歴とオプションの操作。 */
export class PaletteHistoryControls {
	private readonly unsubscribeDisplay: () => void;
	private readonly suggest: SearchHistorySuggest;
	private readonly eventController = new AbortController();
	private readonly buttons: HTMLElement[] = [];
	private activeMenu?: PaletteMenu;
	private historyButton?: HTMLButtonElement;
	private optionsButton?: HTMLButtonElement;

	constructor(private readonly options: PaletteHistoryControlsOptions) {
		this.suggest = new SearchHistorySuggest(options.containerEl, options.apply);
		this.unsubscribeDisplay = options.plugin.paletteDisplaySettings.subscribe(
			options.surface,
			({ highlightSearchMatches }) =>
				options.hostEl.toggleClass(
					"my-palette-highlight-disabled",
					!highlightSearchMatches,
				),
		);
		this.addButtons();
		this.registerEvents();
	}

	destroy(): void {
		// Why: サイドバーの外枠は、プラグインを解除せずに作り直されることがある。そのため、
		// 古い外枠が持つリスナーは同時に解放しなければならない。
		this.eventController.abort();
		this.activeMenu?.close();
		this.unsubscribeDisplay();
		this.options.hostEl.removeClass("my-palette-highlight-disabled");
		this.suggest.destroy();
		for (const button of this.buttons) button.remove();
	}

	close(): void {
		// 結果の押下はイベントの伝播を止めるので、ホストは両方のオーバーレイを明示的に閉じる。
		this.activeMenu?.close();
		this.suggest.close();
	}

	canOpenSortMenu(): boolean {
		return Boolean(this.options.setSorting && this.options.getSortOptions?.().length);
	}

	update(input = this.options.inputEl.value): void {
		this.updateHotkeyHint();
		if (!this.suggest.isOpen) return;
		const context = this.options.getContext(input);
		// Why: 検索履歴の一覧は独立した閲覧の画面である。新しい検索を打っても、
		// その一覧に出ている保存済みの項目を隠したり並べ替えたりしてはいけない。
		this.suggest.update(
			this.options.plugin.getSearchHistorySuggestions(
				"",
				context.category,
				context.includeIgnored,
			),
		);
	}

	private addButtons(): void {
		const { containerEl } = this.options;
		const optionsButton = containerEl.createEl("button", {
			cls: "clickable-icon my-palette-options-button",
			attr: { type: "button", "aria-label": t("palette.control.options") },
		});
		this.optionsButton = optionsButton;
		// Why: メニューは先頭にオプション(スイッチと選択肢)を置き、その画面の操作が続く。
		setIcon(optionsButton, ICONS.options);
		// Why: 開いているメニューは、クリックが届く前に押下そのもので閉じられてしまうことがある。
		// そのため、最初に起きる pointerdown で状態を読む。
		let menuWasOpen = false;
		this.listen(optionsButton, "pointerdown", () => {
			menuWasOpen = this.activeMenu !== undefined;
		});
		this.listen(optionsButton, "mousedown", consumePointerEvent);
		this.listen(optionsButton, "click", (event) => {
			consumePointerEvent(event);
			const shouldClose = menuWasOpen;
			menuWasOpen = false;
			if (shouldClose) {
				this.activeMenu?.close();
				return;
			}
			this.showOptionsMenu(event);
		});

		const historyButton = containerEl.createEl("button", {
			cls: "clickable-icon my-palette-history-button",
			attr: {
				type: "button",
				"aria-label": t("palette.control.history"),
			},
		});
		this.historyButton = historyButton;
		this.updateHotkeyHint();
		// Why: 時計のアイコンは、汎用のドロップダウンを連想させずに保存済みの検索を示す。
		setIcon(historyButton, ICONS.history);
		this.buttons.push(optionsButton, historyButton);
		this.listen(historyButton, "mousedown", consumePointerEvent);
		this.listen(historyButton, "click", (event) => {
			consumePointerEvent(event);
			this.toggle();
		});
	}

	private updateHotkeyHint(): void {
		const hotkeys = this.options.plugin.settings.hotkeys ?? DEFAULT_HOTKEYS;
		this.optionsButton?.setAttribute(
			"aria-label",
			hotkeys.optionsMenu
				? t("palette.control.optionsHotkey", { hotkey: formatHotkey(hotkeys.optionsMenu) })
				: t("palette.control.options"),
		);
		const hotkey = hotkeys.history;
		if (!this.historyButton) return;
		// Why: Obsidian は aria-label をツールチップとして出すので、title も付けると二重に出る。
		this.historyButton.setAttribute(
			"aria-label",
			hotkey
				? t("palette.control.historyHotkey", { hotkey: formatHotkey(hotkey) })
				: t("palette.control.history"),
		);
		if (!hotkey) {
			this.historyButton.removeAttribute("aria-keyshortcuts");
			return;
		}
		const names = { Ctrl: "Control", Alt: "Alt", Shift: "Shift", Meta: "Meta" };
		this.historyButton.setAttribute(
			"aria-keyshortcuts",
			[...hotkey.modifiers.map((modifier) => names[modifier]), hotkey.key].join("+"),
		);
	}

	/**
	 * オプションのメニューを、ボタンのすぐ下の、いつも同じ場所に開く。最初の操作が選ばれた状態になるので、
	 * Enter ですぐ動く。もう一度キーを押すと閉じる。
	 */
	private toggleOptionsMenuFromKeyboard(): void {
		if (this.activeMenu) {
			this.activeMenu.close();
			return;
		}
		const button = this.optionsButton;
		if (!button) return;
		const rect = button.getBoundingClientRect();
		this.showOptionsMenu(
			markKeyboardMenuEvent(
				new MouseEvent("click", {
					clientX: rect.left,
					clientY: rect.bottom,
					view: button.ownerDocument.defaultView,
				}),
			),
		);
	}

	private showOptionsMenu(event: MouseEvent): void {
		const { plugin, hostEl, moveToSidebar } = this.options;
		const menu = this.replaceActiveMenu();
		// Why: 選択肢はパレットに並ぶ一覧を変えるので、メニューの先頭に置く。項目を選ぶと、
		// 後ろの一覧が変わるのでメニューを閉じる。
		const choices = (this.options.getChoices?.() ?? []).filter(({ isHidden }) => !isHidden);
		for (const choice of choices) {
			menu.addHeading(choice.label);
			for (const option of choice.items)
				menu.addItem((item) =>
					item
						.setTitle(option.label)
						.setIcon(option.icon ?? null)
						.setChecked(option.value === choice.value)
						.onClick(() => choice.choose(option.value)),
				);
			menu.addSeparator();
		}
		// Why: スイッチは先に置く。Enter で、それぞれのショートカットを覚えなくても切り替えられるようにするため。
		// 各項目は開いたままにし、続けていくつも切り替えられるようにする。
		const switches = (this.options.getSwitches?.() ?? []).filter(({ isHidden }) => !isHidden);
		const offersHighlight = this.options.showHighlightOption !== false;
		const offersFileSearch = this.options.showFileSearchOptions === true;
		// Why: 中身のない見出しは、ただのノイズになる。
		if (switches.length > 0 || offersHighlight || offersFileSearch)
			menu.addHeading(t("palette.control.optionsHeading"));
		const addFileSearchToggle = ({ key, action }: FileSearchToggle): void => {
			menu.addItem((item) =>
				withAction(item, action)
					.setSwitch(plugin.settings.file[key])
					.setKeepOpen()
					.onClick(() => {
						plugin.settings.file[key] = !plugin.settings.file[key];
						void plugin.saveSettings().then(() => {
							item.setSwitch(plugin.settings.file[key]);
							// Why: 入力し直したときと同じ経路で、結果を検索し直させる。
							this.options.inputEl.dispatchEvent(new Event("input"));
						});
					}),
			);
		};
		const fileSearchToggles = offersFileSearch ? FILE_SEARCH_TOGGLES : [];
		// Why: 「ひらがなとカタカナ」は除外ファイルのスイッチより前、「拡張子除外」は後ろに置く。
		for (const toggle of fileSearchToggles.filter(({ placement }) => placement === "leading"))
			addFileSearchToggle(toggle);
		for (const toggle of switches) {
			menu.addItem((item) =>
				item
					.setTitle(toggle.label)
					.setIcon(toggle.icon ?? null)
					.setTooltip(toggle.description)
					.setSwitch(toggle.value)
					.setKeepOpen()
					.onClick(() => {
						toggle.flip();
						item.setSwitch(toggle.value);
					}),
			);
		}
		if (offersHighlight)
			menu.addItem((item) =>
				withAction(item, MENU_ACTIONS.highlightSearchMatches)
					.setSwitch(
						plugin.paletteDisplaySettings.get(this.options.surface)
							.highlightSearchMatches,
					)
					.setKeepOpen()
					.onClick(() => {
						void plugin.paletteDisplaySettings
							.toggleHighlight(this.options.surface)
							.then(() =>
								item.setSwitch(
									plugin.paletteDisplaySettings.get(this.options.surface)
										.highlightSearchMatches,
								),
							);
					}),
			);
		for (const toggle of fileSearchToggles.filter(({ placement }) => placement === "trailing"))
			addFileSearchToggle(toggle);
		// Why: 項目の種類ごとに独自のグループを持たせる。オプション、この画面の操作、ヘルプ、
		// 破壊的な消去が、1つの一覧に見えないようにするため。
		menu.addSeparator();
		// Why: 共有の操作は、すでにワークスペースにある常駐のビューでも使われる。そこでは、
		// モーダルの移動の操作を出してはいけない。
		if (moveToSidebar)
			menu.addItem((item) =>
				withAction(item, MENU_ACTIONS.moveToRightSidebar).onClick(moveToSidebar),
			);
		if (this.options.moveToCenter)
			menu.addItem((item) =>
				withAction(item, MENU_ACTIONS.moveToCenter).onClick(this.options.moveToCenter!),
			);
		this.options.populateActions?.(menu, event);
		menu.addSeparator();
		menu.addItem((item) =>
			withAction(item, MENU_ACTIONS.openPluginSettings).onClick(this.options.openSettings),
		);
		menu.addSeparator();
		menu.addItem((item) => withAction(item, MENU_ACTIONS.help).onClick(() => this.showHelp()));
		menu.addSeparator();
		// Why: 破壊的な消去は最後に置き、押した瞬間に最初に届かないようにする。
		this.addClearHistoryItem(menu);
		menu.setParentElement(hostEl);
		showMenuAtEvent(menu, event);
	}

	private replaceActiveMenu(): PaletteMenu {
		this.close();
		const menu = new PaletteMenu();
		this.activeMenu = menu;
		menu.onHide(() => {
			if (this.activeMenu === menu) this.activeMenu = undefined;
		});
		return menu;
	}

	private toggleSortMenuFromKeyboard(): void {
		if (this.activeMenu) {
			this.activeMenu.close();
			return;
		}
		const keys = this.options.getSortOptions?.() ?? [];
		if (!this.options.setSorting || keys.length === 0) return;
		const rect = this.options.inputEl.getBoundingClientRect();
		this.showSortMenu(
			markKeyboardMenuEvent(
				new MouseEvent("click", {
					clientX: rect.left,
					clientY: rect.bottom,
					view: this.options.inputEl.ownerDocument.defaultView,
				}),
			),
			keys,
		);
	}

	openSortMenu(event: MouseEvent, anchorEl: HTMLElement): void {
		const keys = this.options.getSortOptions?.() ?? [];
		if (!this.options.setSorting || keys.length === 0) return;
		if (event.detail === 0) {
			const rect = anchorEl.getBoundingClientRect();
			event = markKeyboardMenuEvent(
				new MouseEvent("click", {
					clientX: rect.left,
					clientY: rect.bottom,
					view: anchorEl.ownerDocument.defaultView,
				}),
			);
		}
		this.showSortMenu(event, keys);
	}

	private showSortMenu(event: MouseEvent, keys: readonly PaletteSortKey[]): void {
		const menu = this.replaceActiveMenu();
		const sortItems = new Map<PaletteSortKey, PaletteMenuItem>();
		let defaultItem: PaletteMenuItem | undefined;
		menu.addItem((item) => {
			defaultItem = item
				.setTitle(t("sorting.default"))
				.setKeepOpen()
				.onClick(() => {
					this.options.setSorting?.();
					syncSortMenu(this.options.getSorting?.());
				});
		});
		menu.addSeparator();
		for (const key of PALETTE_SORT_KEYS) {
			if (!keys.includes(key)) continue;
			menu.addItem((item) => {
				sortItems.set(key, item);
				item.setKeepOpen().onClick(() => {
					const current = this.options.getSorting?.();
					this.options.setSorting?.({
						key,
						desc: current?.key === key ? !current.desc : defaultSortDirection(key),
					});
					syncSortMenu(this.options.getSorting?.());
				});
			});
		}
		const syncSortMenu = (current?: PaletteSort) => {
			defaultItem?.setChecked(current === undefined);
			for (const [key, item] of sortItems) {
				const isCurrent = current?.key === key;
				const desc = isCurrent ? current.desc : defaultSortDirection(key);
				const direction = desc ? t("sorting.descending") : t("sorting.ascending");
				item.setTitle(`${SORT_LABELS[key]} · ${direction}`).setChecked(isCurrent);
			}
		};
		syncSortMenu(this.options.getSorting?.());
		menu.setParentElement(this.options.hostEl);
		showMenuAtEvent(menu, event);
	}

	private showHelp(): void {
		const { plugin, surface, showHelp } = this.options;
		if (showHelp) showHelp();
		else
			new PaletteHelpModal(
				plugin.app,
				availableModes(plugin.settings, plugin.integrationAvailability.current),
				surface,
				plugin.settings.hotkeys,
			).open();
	}

	/** この画面のカテゴリだけを消去する。元に戻せないので、確認パレットを経る。 */
	private addClearHistoryItem(menu: PaletteMenu): void {
		const { plugin, historyCategories } = this.options;
		menu.addItem((item) =>
			item
				.setTitle(t("palette.control.clearHistory"))
				.setIcon(ICONS.delete)
				.setWarning(true)
				.onClick(() =>
					plugin.openConfirm({
						title: t("palette.confirmClear.title"),
						paragraphs: [t("palette.confirmClear.body")],
						action: t("palette.confirmClear.action"),
						onConfirm: () => {
							plugin.clearSearchHistoryCategories(historyCategories);
							new Notice(t("palette.notice.historyCleared"));
							this.update();
						},
					}),
				),
		);
	}

	private registerEvents(): void {
		const { inputEl, hostEl } = this.options;
		const doc = hostEl.ownerDocument;
		const win = doc.defaultView;
		if (!win) return;
		this.listen(inputEl, "input", () => this.update());
		this.listen(inputEl, "focus", () => this.updateHotkeyHint());
		this.listen(inputEl, "keydown", (event) => this.handleKeyDown(event), true);
		this.listen(
			win,
			"keydown",
			(event) => {
				if (
					event.key !== "Escape" ||
					!this.suggest.isOpen ||
					!(event.target instanceof win.Node) ||
					!hostEl.contains(event.target)
				)
					return;
				event.preventDefault();
				event.stopImmediatePropagation();
				this.suggest.close();
			},
			true,
		);
		this.listen(doc, "mousedown", (event) => {
			const target = event.target;
			if (
				!(target instanceof win.Node) ||
				!this.suggest.isOpen ||
				this.suggest.contains(target) ||
				target === inputEl ||
				(target.instanceOf(Element) && target.closest(".my-palette-history-button"))
			)
				return;
			this.suggest.close();
		});
	}

	private listen<K extends keyof WindowEventMap>(
		target: Window | Document | HTMLElement,
		type: K,
		listener: (event: WindowEventMap[K]) => void,
		capture = false,
	): void {
		target.addEventListener(type, listener as EventListener, {
			capture,
			signal: this.eventController.signal,
		});
	}

	private handleKeyDown(event: KeyboardEvent): void {
		// IME の変換中のキーは IME のもの。文字を確定するための Enter も含む。
		if (event.isComposing) return;
		const hotkeys = this.options.plugin.settings.hotkeys ?? DEFAULT_HOTKEYS;
		if (matchesHotkey(event, hotkeys.history)) {
			event.preventDefault();
			event.stopImmediatePropagation();
			this.show();
			return;
		}
		if (matchesHotkey(event, hotkeys.optionsMenu)) {
			event.preventDefault();
			event.stopImmediatePropagation();
			this.toggleOptionsMenuFromKeyboard();
			return;
		}
		if (this.canOpenSortMenu() && matchesHotkey(event, hotkeys.sortMenu)) {
			event.preventDefault();
			event.stopImmediatePropagation();
			this.toggleSortMenuFromKeyboard();
			return;
		}
		if (!this.suggest.isOpen) return;
		if (event.key === "ArrowDown" || event.key === "ArrowUp") {
			if (!this.suggest.moveSelection(event.key === "ArrowDown" ? 1 : -1)) return;
			event.preventDefault();
			event.stopImmediatePropagation();
			return;
		}
		if (event.key !== "Enter" || !this.suggest.selectCurrent()) return;
		event.preventDefault();
		event.stopImmediatePropagation();
	}

	private show(): void {
		this.activeMenu?.close();
		const { inputEl, plugin } = this.options;
		const context = this.options.getContext(inputEl.value);
		this.suggest.show(
			plugin.getSearchHistorySuggestions("", context.category, context.includeIgnored),
		);
		this.options.focusInput?.();
		inputEl.focus({ preventScroll: true });
		inputEl.setSelectionRange(inputEl.value.length, inputEl.value.length);
	}

	private toggle(): void {
		if (this.suggest.isOpen) {
			this.suggest.close();
			return;
		}
		this.show();
	}
}

function consumePointerEvent(event: MouseEvent): void {
	event.preventDefault();
	event.stopPropagation();
}
