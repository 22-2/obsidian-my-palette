import { Notice, type App, type TFile } from "obsidian";
import { PaletteMenu } from "src/ui/paletteMenu";
import { showMenuAtEvent } from "src/ui/menus";
import { homeItemId } from "src/features/palette/homeItems";
import type MyPalettePlugin from "src/main";
import {
	choosingOpensMenu,
	type EverythingScope,
	type PaletteMode,
	type PaletteResult,
	usesSourceNote,
	isBookmarkGroupResult,
	type AuditKind,
	type BookmarkGroupResult,
} from "src/core/results";
import {
	SelectionModal,
	type SelectionHighlightOptions,
	type SelectionItem,
} from "src/ui/selectionModal";
import { openPaletteResultInBackground } from "src/features/palette/backgroundResultActions";
import { executePaletteResult } from "src/features/palette/executePaletteResult";
import { canPreviewResult } from "src/features/palette/resultPreview";
import type { ActionKind } from "src/features/palette/resultActions";
import {
	PaletteSearchSession,
	paletteRouteChrome,
	palettePageFooter,
	paletteSectionOf,
	paletteDigitRows,
	type FixedPaletteMode,
	type PaletteSearchState,
} from "src/features/palette/PaletteSearchSession";
import { ContentPreview } from "src/features/palette/contentPreview";
import { toPaletteSelectionItem } from "src/features/palette/resultPresentation";
import { populatePaletteResultMenu } from "src/features/palette/actions/resultContextMenu";
import {
	gitMatchToggleOptions,
	syncGitMatchToggle,
} from "src/features/palette/actions/gitMatchView";
import { addSaveSearchAction } from "src/features/palette/actions/savedSearchMenu";
import { PaletteHistoryControls } from "src/ui/PaletteHistoryControls";
import type { PaletteRestoreState } from "src/features/palette/restoreState";
import { PALETTE_HISTORY_CATEGORIES } from "src/features/palette/searchHistory";
import {
	isPaletteSortableMode,
	paletteSortKeys,
	paletteSortPresentation,
} from "src/core/paletteSorting";
import { ignoredToggleOptions, syncIgnoredToggle } from "src/features/palette/ignoredToggle";
import { createAuditKindChoice, syncAuditKindChoice } from "src/features/palette/auditKindChoice";
import {
	createBookmarkViewChoice,
	syncBookmarkViewChoice,
} from "src/features/palette/bookmarkViewChoice";
import { bookmarkGroupPage, bookmarkGroupPathOf } from "src/features/palette/bookmarkGroupPage";
import { addBookmarkModeMenuItems } from "src/features/palette/actions/bookmarkModeMenu";
import type { BookmarkView } from "src/core/bookmarkView";
import type { MenuChoice, PanelChoice } from "src/ui/panelChoice";
import type { PanelSwitch } from "src/ui/panelSwitch";
import { t } from "src/i18n";

export interface PaletteModalOptions {
	/** Home ではファイルの上にモードの一覧を出す。ファイルだけのパレットでは off にする。 */
	modeEntries?: boolean;
	/** 再開できるほど最近閉じられたパレットの状態。 */
	restore?: PaletteRestoreState;
	/** 元のノートに依存するモード(リンク、プロパティ)が、アクティブなノートの代わりに読むノート。 */
	sourceFile?: TFile;
	/** プロパティで一緒に編集する複数のノート。フッターはその件数を出す。 */
	sourceFiles?: readonly TFile[];
}

function sourceFooterText(
	app: App,
	mode: PaletteMode,
	sourceFile?: TFile,
	sourceFiles?: readonly TFile[],
): string {
	// 元のノートを読まないモードでは、元ファイルを出さない。
	if (!usesSourceNote(mode)) return "";
	if (sourceFiles && sourceFiles.length > 1)
		return t("palette.source.notes", { count: sourceFiles.length });
	return t("view.source", {
		source: sourceFile?.path ?? app.workspace.getActiveFile()?.path ?? t("view.noActiveNote"),
	});
}

export class PaletteModal extends SelectionModal<PaletteResult> {
	private readonly session: PaletteSearchSession;
	private readonly contentPreview: ContentPreview;
	private activeMenu?: PaletteMenu;
	private historyControls?: PaletteHistoryControls;
	private ignoredToggle?: PanelSwitch;
	private gitMatchToggle?: PanelSwitch;
	private auditKindChoice?: PanelChoice<AuditKind>;
	private bookmarkViewChoice?: PanelChoice<BookmarkView>;
	private mode: PaletteMode = "file";
	private everythingScope: EverythingScope = "vault";
	private state?: PaletteSearchState;
	private homeView?: { activeIndex: number; scrollTop: number; id?: string };
	private readonly modeEntries: boolean;
	private readonly restore?: PaletteRestoreState;
	private readonly sourceFile?: TFile;
	private readonly sourceFiles?: readonly TFile[];

	constructor(
		app: App,
		private readonly plugin: MyPalettePlugin,
		initialInput = "",
		fixedMode?: FixedPaletteMode,
		{ modeEntries = false, restore, sourceFile, sourceFiles }: PaletteModalOptions = {},
	) {
		super(
			{
				title: t("palette.title.files"),
				getHotkeys: () => plugin.settings.hotkeys,
				placeholder: t("palette.placeholder.files"),
				initialInput,
				selectionMode: "extended",
				footerText: sourceFooterText(app, fixedMode ?? "file", sourceFile, sourceFiles),
			},
			app,
		);
		this.contentPreview = new ContentPreview(app, () =>
			this.session.current.mode === "everything" ? this.session.current.query : "",
		);
		this.modeEntries = modeEntries;
		this.restore = restore;
		this.sourceFile = sourceFile;
		this.sourceFiles = sourceFiles;
		this.session = new PaletteSearchSession(this.plugin, {
			initialInput,
			fixedMode,
			initialRoute: restore?.route,
			initialNavigation: restore?.navigation,
			modeEntries,
			sourceFile,
			sourceFiles,
			includeIgnored: restore?.includeIgnored ?? false,
			onModesChange: () => this.refreshSuggestions(),
			onProviderChange: () =>
				this.refreshSuggestionsKeepingSelection((left, right) => left.id === right.id),
			onStateChange: (state) => {
				if (this.state?.input !== state.input || this.state?.mode !== state.mode)
					this.contentPreview.reset();
				if (this.state?.route.kind === "home" && state.route.kind !== "home")
					this.rememberHomeView();
				this.state = state;
				// `alias + Space` moves into a mode and leaves only the query behind.
				if (this.inputEl.value !== state.input) this.panelInput(state.input);
				this.mode = state.mode;
				this.everythingScope = state.everythingScope;
				this.updateMatchQuery(state.query);
				this.updateMode();
				this.updateResultCount(state.resultCount);
				if (state.error) this.emptyStateText = state.error;
				// Why: 残す結果がない検索は、古い行の代わりにスピナーを出す。背景の再読み込みは結果を残す。
				if (state.loading && !state.results.length) this.clearSuggestions();
			},
		});
	}

	protected override onSelectionModalOpen(): void {
		// SelectionModal が初期の入力を適用して更新する。
		const restore = this.restore;
		// 実行したコマンドが最近使った順で上へ動くように、並びは開き直すまでに変わりうる。
		// 行の位置ではなく、選んでいた結果を選び直す。
		if (restore) this.restoreResultView(restore, (item) => item.id === restore.id);
		this.historyControls = new PaletteHistoryControls({
			plugin: this.plugin,
			surface: "palette",
			historyCategories: PALETTE_HISTORY_CATEGORIES,
			inputEl: this.inputEl,
			containerEl: this.inputEl.parentElement ?? this.modalEl,
			hostEl: this.modalEl,
			getContext: (input) => this.session.getSearchHistoryContext(input),
			getSortOptions: () => {
				const state = this.session.current;
				return state.route.kind !== "other" &&
					!(this.modeEntries && state.route.kind === "home") &&
					isPaletteSortableMode(state.mode)
					? paletteSortKeys(state.mode)
					: [];
			},
			getSorting: () => this.session.getSorting(),
			setSorting: (sorting) => {
				this.session.setSorting(sorting);
				this.refreshSuggestionsKeepingSelection((left, right) => left.id === right.id);
			},
			apply: (result) => this.applySearchHistory(result),
			openSettings: () => {
				this.close();
				this.plugin.openSettings();
			},
			focusInput: () => this.focusSearchInput(),
			moveToSidebar: () => this.moveToSidebar(),
			moveToCenter: () => this.moveToSidebar("center"),
			getSwitches: () => this.switches,
			populateActions: (menu) => {
				addSaveSearchAction(menu, this.plugin, this.session.captureSavedSearch());
				this.populateBookmarkActions(menu);
			},
			getChoices: () => this.choices(),
			showHighlightOption: false,
			showFileSearchOptions: true,
		});
		this.auditKindChoice = createAuditKindChoice(this.plugin, () => {
			this.session.clearSavedAuditKind();
			this.updateMode();
			this.refreshSuggestions();
		});
		this.bookmarkViewChoice = createBookmarkViewChoice(this.plugin, () => {
			// Why: フラットビューにはグループの階層がないので、切り替えたら最上位の一覧へ戻す。
			this.session.leavePages();
			this.refreshSuggestions();
		});
		this.ignoredToggle = this.addSwitch(
			ignoredToggleOptions(this.session.current.ignoredScope, (value) => {
				this.session.setIgnoredScope(value);
				this.refreshSuggestions();
			}),
		);
		syncIgnoredToggle(this.ignoredToggle, this.mode);
		this.gitMatchToggle = this.addSwitch(
			gitMatchToggleOptions((matchesOnly) => {
				this.session.setGitShowAll(!matchesOnly);
				this.refreshSuggestions();
			}),
		);
		syncGitMatchToggle(this.gitMatchToggle, this.session.current.route);
	}

	/** 次の「ホームを開く」で再開するもの: 入力、範囲のオプション、行とスクロール位置。 */
	private captureRestoreState(): PaletteRestoreState {
		return {
			input: this.session.current.input,
			route: this.session.current.route,
			navigation: [...this.session.navigationFrames],
			includeIgnored: this.session.current.ignoredScope,
			...this.currentResultView(),
			id: this.getSelectedItem()?.id,
		};
	}

	protected override pairsBrackets(): boolean {
		return this.session.current.mode === "file";
	}

	protected override onSelectionModalClose(): void {
		this.contentPreview.dispose();
		this.plugin.paletteOpener.releaseModal(this);
		this.plugin.paletteOpener.rememberClosedPalette(this.captureRestoreState());
		// このセッションが要求のシグナルを持つ。共有のクライアントをここでキャンセルすると、
		// まだ開いているサイドバーのビューの検索も中断してしまうため。
		this.session.dispose();
		this.activeMenu?.close();
		this.activeMenu = undefined;
		this.historyControls?.destroy();
		this.historyControls = undefined;
		this.ignoredToggle = undefined;
		this.gitMatchToggle = undefined;
		this.auditKindChoice = undefined;
		this.bookmarkViewChoice = undefined;
	}

	/** ブックマークのモードの画面の操作を、オプションのメニューに加える。 */
	private populateBookmarkActions(menu: PaletteMenu): void {
		if (this.mode !== "bookmark") return;
		addBookmarkModeMenuItems({
			menu,
			plugin: this.plugin,
			groupPath: bookmarkGroupPathOf(this.session.current.route),
			onBookmarksChanged: () => this.refreshSuggestions(),
			onNoteActionDone: () => this.close(),
		});
	}

	private choices(): MenuChoice[] {
		const choices: MenuChoice[] = [];
		if (this.auditKindChoice) choices.push(this.auditKindChoice);
		if (this.bookmarkViewChoice) choices.push(this.bookmarkViewChoice);
		return choices;
	}

	protected override highlightOptions(): SelectionHighlightOptions {
		return { foldKana: this.plugin.settings.file.foldKana };
	}

	override renderSuggestion(result: PaletteResult, el: HTMLElement): void {
		super.renderSuggestion(result, el);
		this.contentPreview.observe(result, el, this.session.current.query);
	}

	protected override toSelectionItem(result: PaletteResult): SelectionItem {
		return toPaletteSelectionItem(this.app, result, {
			openExternalMarkdownInObsidian: this.plugin.settings.openExternalMarkdownInObsidian,
			pinned:
				this.modeEntries &&
				this.session.current.route.kind === "home" &&
				this.plugin.homeItems?.pinned.includes(homeItemId(result) ?? ""),
		});
	}

	protected override async onItemActivated(result: PaletteResult, _event: Event): Promise<void> {
		if (choosingOpensMenu(result)) {
			this.showActiveRowContextMenu();
			return;
		}
		await this.activatePaletteResult("primary", result);
	}

	protected override onResultFocus(): void {
		// モードに入るのはナビゲーションであり、そこへ入るために打ったエイリアスは検索ではない。
		const mode = this.getSelectedItem()?.mode;
		if (mode === "mode-entry") return;
		this.session.commitCurrentSearch();
	}

	protected override async onSuggestionMiddleClick(result: PaletteResult): Promise<void> {
		if (result.mode === "search-history") {
			this.applySearchHistory(result);
			return;
		}
		const activeLeaf = this.app.workspace.getMostRecentLeaf();
		try {
			await this.openResultInBackground(result);
		} finally {
			if (activeLeaf && this.app.workspace.getMostRecentLeaf() !== activeLeaf)
				this.app.workspace.setActiveLeaf(activeLeaf, { focus: false });
			this.inputEl.focus({ preventScroll: true });
		}
	}

	protected override handlesSuggestionMiddleClick(): boolean {
		return true;
	}

	protected override handlesSuggestionContextMenu(): boolean {
		return true;
	}

	protected override onSuggestionContextMenu(result: PaletteResult, event: MouseEvent): void {
		this.selected = result;
		const menu = this.replaceActiveMenu(new PaletteMenu());
		populatePaletteResultMenu({
			app: this.app,
			plugin: this.plugin,
			menu,
			result,
			isHome: this.modeEntries && this.session.current.route.kind === "home",
			selectedItems: this.getSelectedItems(),
			activate: (action, selected) => this.activatePaletteResult(action, selected),
			openSelected: (selected) => this.openAllInTabs(selected),
			openInBackground: (selected) => this.openResultInBackground(selected),
			applySearchHistory: (history) => this.applySearchHistory(history),
			onNoteActionSelected: () => this.close(),
			onNoteActionDone: () => this.close(),
			onResultsChanged: () => this.refreshSuggestions(),
		});
		menu.setParentElement(this.modalEl);
		showMenuAtEvent(menu, event);
	}

	override async getSuggestions(input: string): Promise<PaletteResult[]> {
		this.contentPreview.reset();
		return await this.session.search(input);
	}

	private updateMode(): void {
		const state = this.state ?? this.session.current;
		this.modalEl.setAttribute("data-route", state.route.kind);
		const chrome = paletteRouteChrome(
			state,
			this.session.modeAlias,
			this.modeEntries,
			this.session.auditKind,
		);
		this.updatePlaceholder(chrome.placeholder);
		this.setModeChip(chrome.chip);
		this.modalEl.setAttribute("data-mode", this.mode);
		this.modalEl.setAttribute("data-everything-scope", this.everythingScope);
		syncIgnoredToggle(this.ignoredToggle, this.mode);
		syncGitMatchToggle(this.gitMatchToggle, state.route);
		syncAuditKindChoice(this.auditKindChoice, this.mode, this.session.auditKind);
		syncBookmarkViewChoice(
			this.bookmarkViewChoice,
			this.mode,
			this.plugin.settings.bookmark.view,
		);
		this.updateFooterText(
			palettePageFooter(state.route) ??
				sourceFooterText(
					this.app,
					this.mode,
					this.session.savedSourceFiles?.[0] ?? this.sourceFile,
					this.session.savedSourceFiles ?? this.sourceFiles,
				),
		);
		const canSort =
			state.route.kind !== "other" &&
			!(this.modeEntries && state.route.kind === "home") &&
			isPaletteSortableMode(state.mode);
		this.updateSortStatus(
			canSort ? paletteSortPresentation(this.session.getSorting()) : undefined,
			(event, button) => this.historyControls?.openSortMenu(event, button),
		);
	}

	protected override sectionOf(result: PaletteResult): string | undefined {
		return paletteSectionOf(this.state, result);
	}

	protected override onSuggestionEscape(): void {
		if (this.returnFromPage()) return;
		if (this.state && this.state.route.kind !== "home") this.returnToHome();
		else this.close();
	}

	protected override onEmptyBackspace(): boolean {
		if (this.returnFromPage()) return true;
		if (this.state?.route.kind === "home" || !this.state) return false;
		this.returnToHome();
		return true;
	}

	protected override onSuggestionTab(result: PaletteResult): boolean {
		if (result.mode !== "mode-entry") return false;
		this.enterMode(result);
		return true;
	}

	protected override onModeChipClick(): void {
		if (!this.returnFromPage()) this.returnToHome();
	}

	private returnFromPage(): boolean {
		const previous = this.session.returnFromPage();
		if (!previous) return false;
		this.restoreResultView(previous.view, (item) => item.id === previous.view.id);
		this.panelInput(previous.input);
		this.refreshSuggestions();
		this.focusSearchInput();
		return true;
	}

	private enterMode(result: Extract<PaletteResult, { mode: "mode-entry" }>): void {
		if (result.unavailable) return;
		if (this.session.current.route.kind === "home") this.rememberHomeView();
		this.session.enterMode(result.modeId);
		this.panelInput("");
		this.clearSuggestions();
		this.refreshSuggestions();
		this.focusSearchInput();
	}

	private rememberHomeView(): void {
		if (this.homeView) return;
		this.homeView = { ...this.currentResultView(), id: this.getSelectedItem()?.id };
	}

	/** 入力を空にして Home に戻り、元の一覧位置を復元する。 */
	private returnToHome(): void {
		this.session.returnToHome();
		const view = this.homeView;
		this.homeView = undefined;
		if (view) this.restoreResultView(view, (item) => item.id === view.id);
		this.panelInput("");
		this.refreshSuggestions();
		this.focusSearchInput();
	}

	private panelInput(input: string): void {
		this.inputEl.value = input;
		this.inputEl.setSelectionRange(input.length, input.length);
	}

	private moveToSidebar(location?: "center"): void {
		// Why: 閉じる前に、いまの検索と Obsidian の除外ファイルのオプションをコピーする。エイリアス付きの
		// 入力にはモードが含まれるので、新しいペインは同じモードに入り直す。
		// 新しいペインは、ほかのサイドバーのパレットを置き換えずに、この検索を残す。
		// 閉じてから開くので、新しい入力がフォーカスを保てる。
		const navigation = [...this.session.navigationFrames];
		const route = navigation.length ? this.session.current.route : undefined;
		const input = route ? this.session.input : this.session.prefixedInput;
		const includeIgnored = this.session.current.ignoredScope;
		this.close();
		void this.plugin.paletteOpener.openNewPaletteView({
			input,
			includeIgnored,
			...(location ? { location } : {}),
			...(route ? { route, navigation } : {}),
		});
	}

	private async activatePaletteResult(
		action: ActionKind,
		result: PaletteResult,
		closePalette = true,
	): Promise<void> {
		if (!result) return;
		if (result.mode === "search-history") {
			this.applySearchHistory(result);
			return;
		}
		if (result.mode === "mode-entry") {
			this.enterMode(result);
			return;
		}
		if (result.mode === "saved-search") {
			if (action !== "primary") return;
			const error = this.session.activateSavedSearch(result.search);
			if (error) {
				new Notice(error);
				return;
			}
			this.ignoredToggle?.set(result.search.includeIgnored);
			this.panelInput(result.search.query);
			this.clearSuggestions();
			this.refreshSuggestions();
			this.focusSearchInput();
			return;
		}
		if (result.mode === "git" && result.kind === "commit" && action === "primary") {
			this.session.enterPage(
				{ kind: "git-commit", commit: result },
				{ ...this.currentResultView(), id: result.id },
			);
			this.panelInput("");
			this.refreshSuggestions();
			this.focusSearchInput();
			return;
		}
		if (isBookmarkGroupResult(result) && action === "primary") {
			this.enterBookmarkGroup(result);
			return;
		}
		await executePaletteResult(this.plugin, result, action, {
			closeWhenDone: closePalette,
			search: { mode: this.session.current.mode, query: this.session.current.query },
			active: true,
			autoFocus: closePalette,
			close: () => this.close(),
			showError: (message) => {
				this.emptyStateText = message;
			},
		});
	}

	/** ツリービューのグループの中へ、同じパレットのまま入る。 */
	private enterBookmarkGroup(result: BookmarkGroupResult): void {
		const page = bookmarkGroupPage(this.app, result);
		if (!page) {
			this.emptyStateText = t("bookmark.groupGone");
			return;
		}
		this.session.enterPage(page, { ...this.currentResultView(), id: result.id });
		this.panelInput("");
		this.refreshSuggestions();
		this.focusSearchInput();
	}

	private applySearchHistory(result: Extract<PaletteResult, { mode: "search-history" }>): void {
		this.homeView = undefined;
		this.historyControls?.close();
		// 履歴はプレフィックス付きの形で保存する。Home がそれをモードに戻す。
		this.session.returnToHome();
		this.session.setIgnoredScope(Boolean(result.includeIgnored));
		this.ignoredToggle?.set(Boolean(result.includeIgnored));
		this.inputEl.value = this.plugin.formatSearchHistoryInput(result);
		this.refreshSuggestions();
		this.inputEl.focus({ preventScroll: true });
		this.inputEl.setSelectionRange(this.inputEl.value.length, this.inputEl.value.length);
	}

	private replaceActiveMenu(menu: PaletteMenu): PaletteMenu {
		this.activeMenu?.close();
		this.activeMenu = menu;
		menu.onHide(() => {
			if (this.activeMenu === menu) this.activeMenu = undefined;
		});
		return menu;
	}

	/** 選んだ結果を、それぞれ新しいタブで開く。パレットを閉じてフォーカスを移すのは、最後の1件だけ。 */
	private async openAllInTabs(results: readonly PaletteResult[]): Promise<void> {
		for (const [index, result] of results.entries())
			await this.activatePaletteResult("alternate", result, index === results.length - 1);
	}

	private async openResultInBackground(result: PaletteResult): Promise<void> {
		// Why: 裏で開いてもパレットは閉じないので、成功時の
		// 操作の挙動を、結果の一覧をクリックしていない呼び出し元のために残す。
		await openPaletteResultInBackground(this.plugin, result);
	}

	protected override handlesDigitRows(): boolean {
		return true;
	}

	protected override digitRows(items: readonly PaletteResult[]): number[] {
		return paletteDigitRows(this.state?.route, items);
	}

	protected override handlesSuggestionPreview(): boolean {
		return true;
	}

	protected override async onSuggestionPreview(result: PaletteResult): Promise<void> {
		// Why: グループにはプレビューする中身がないので、右矢印で中へ入る。
		if (isBookmarkGroupResult(result)) {
			this.enterBookmarkGroup(result);
			return;
		}
		if (!canPreviewResult(result)) return;
		this.session.commitCurrentSearch();
		await this.activatePaletteResult("primary", result, false);
	}
}
