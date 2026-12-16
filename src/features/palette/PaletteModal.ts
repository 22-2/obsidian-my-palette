import { type App, type TFile } from "obsidian";
import { PaletteMenu } from "src/ui/paletteMenu";
import { showMenuAtEvent } from "src/ui/menus";
import { ActiveMenu } from "src/ui/activeMenu";
import { homeItemId } from "src/features/palette/homeItems";
import type MyPalettePlugin from "src/main";
import {
	choosingOpensMenu,
	type PaletteMode,
	type PaletteResult,
	usesSourceNote,
	isBookmarkGroupResult,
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
	palettePageFooter,
	paletteSectionOf,
	paletteDigitRows,
	type FixedPaletteMode,
	type PaletteSearchState,
} from "src/features/palette/PaletteSearchSession";
import { PaletteSurfaceController } from "src/features/palette/PaletteSurfaceController";
import { ContentPreview } from "src/features/palette/contentPreview";
import { toPaletteSelectionItem } from "src/features/palette/resultPresentation";
import { populatePaletteResultMenu } from "src/features/palette/actions/resultContextMenu";
import { PaletteHistoryControls } from "src/ui/PaletteHistoryControls";
import type { PaletteRestoreState } from "src/features/palette/restoreState";
import { PALETTE_HISTORY_CATEGORIES } from "src/features/palette/searchHistory";
import {
	isPaletteSortableMode,
	paletteSortKeys,
	paletteSortPresentation,
} from "src/core/paletteSorting";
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
	private readonly surface: PaletteSurfaceController;
	private readonly contentPreview: ContentPreview;
	private readonly activeMenu = new ActiveMenu();
	private state?: PaletteSearchState;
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
				this.surface.observeRoute(state.route);
				this.state = state;
				// `alias + Space` moves into a mode and leaves only the query behind.
				if (this.inputEl.value !== state.input) this.panelInput(state.input);
				this.updateMatchQuery(state.query);
				this.updateMode(state);
				this.updateResultCount(state.resultCount);
				if (state.error) this.emptyStateText = state.error;
				// Why: 残す結果がない検索は、古い行の代わりにスピナーを出す。背景の再読み込みは結果を残す。
				if (state.loading && !state.results.length) this.clearSuggestions();
			},
		});
		this.surface = new PaletteSurfaceController(
			this.plugin,
			this.session,
			{
				setInput: (input) => {
					this.panelInput(input);
					this.refreshSuggestions();
				},
				clearResults: () => this.clearSuggestions(),
				refresh: () => this.refreshSuggestions(),
				focusInput: () => this.focusSearchInput(),
				currentView: () => this.currentResultView(),
				selectedId: () => this.getSelectedItem()?.id,
				restoreView: (view, matches) => this.restoreResultView(view, matches),
				showMessage: (message) => {
					this.emptyStateText = message;
				},
				addSwitch: (options) => this.addSwitch(options),
				updatePlaceholder: (placeholder) => this.updatePlaceholder(placeholder),
				setModeChip: (chip) => this.setModeChip(chip),
				setAttribute: (name, value) => this.modalEl.setAttribute(name, value),
				close: () => this.close(),
			},
			{ modeEntries },
		);
	}

	protected override onSelectionModalOpen(): void {
		// SelectionModal が初期の入力を適用して更新する。
		const restore = this.restore;
		// 実行したコマンドが最近使った順で上へ動くように、並びは開き直すまでに変わりうる。
		// 行の位置ではなく、選んでいた結果を選び直す。
		if (restore) this.restoreResultView(restore, (item) => item.id === restore.id);
		this.surface.historyControls = new PaletteHistoryControls({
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
			apply: (result) => this.surface.applySearchHistory(result),
			openSettings: () => {
				this.close();
				this.plugin.openSettings();
			},
			focusInput: () => this.focusSearchInput(),
			moveToSidebar: () => this.moveToSidebar(),
			moveToCenter: () => this.moveToSidebar("center"),
			getSwitches: () => this.switches,
			populateActions: (menu) =>
				this.surface.populateOptionActions(menu, this.session.captureSavedSearch()),
			getChoices: () => this.surface.choices(),
			showHighlightOption: false,
			showFileSearchOptions: true,
		});
		this.surface.createControls();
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
		this.activeMenu.close();
		this.surface.dispose();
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
			this.surface.applySearchHistory(result);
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
		const menu = this.activeMenu.replace(new PaletteMenu());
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
			applySearchHistory: (history) => this.surface.applySearchHistory(history),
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

	private updateMode(state: PaletteSearchState): void {
		this.surface.render(state);
		this.updateFooterText(
			palettePageFooter(state.route) ??
				sourceFooterText(
					this.app,
					state.mode,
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
			(event, button) => this.surface.historyControls?.openSortMenu(event, button),
		);
	}

	protected override sectionOf(result: PaletteResult): string | undefined {
		return paletteSectionOf(this.state, result);
	}

	protected override onSuggestionEscape(): void {
		if (!this.surface.goBack()) this.close();
	}

	protected override onEmptyBackspace(): boolean {
		return this.surface.goBack();
	}

	protected override onSuggestionTab(result: PaletteResult): boolean {
		if (result.mode !== "mode-entry") return false;
		this.surface.enterMode(result);
		return true;
	}

	protected override onModeChipClick(): void {
		if (!this.surface.returnFromPage()) this.surface.returnToHome();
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
		if (this.surface.handleInPalette(result, action)) return;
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
			this.surface.enterBookmarkGroup(result);
			return;
		}
		if (!canPreviewResult(result)) return;
		this.session.commitCurrentSearch();
		await this.activatePaletteResult("primary", result, false);
	}
}
