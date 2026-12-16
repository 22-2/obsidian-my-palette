import { Notice } from "obsidian";
import {
	isBookmarkGroupResult,
	type AuditKind,
	type BookmarkGroupResult,
	type ModeEntryResult,
	type PaletteResult,
	type PropertyResult,
	type PropertyValueResult,
} from "src/core/results";
import type { BookmarkView } from "src/core/bookmarkView";
import type { SavedSearchState } from "src/core/savedSearches";
import type MyPalettePlugin from "src/main";
import {
	isPropertyPage,
	openPageOf,
	paletteRouteChrome,
	type PalettePage,
	type PaletteRoute,
	type PaletteRouteChrome,
	type PaletteSearchSession,
	type PaletteSearchState,
} from "src/features/palette/PaletteSearchSession";
import type { ActionKind } from "src/features/palette/resultActions";
import { bookmarkGroupPage, bookmarkGroupPathOf } from "src/features/palette/bookmarkGroupPage";
import { addBookmarkModeMenuItems } from "src/features/palette/actions/bookmarkModeMenu";
import { addSaveSearchAction } from "src/features/palette/actions/savedSearchMenu";
import {
	gitMatchToggleOptions,
	syncGitMatchToggle,
} from "src/features/palette/actions/gitMatchView";
import { ignoredToggleOptions, syncIgnoredToggle } from "src/features/palette/ignoredToggle";
import { createAuditKindChoice, syncAuditKindChoice } from "src/features/palette/auditKindChoice";
import {
	createBookmarkViewChoice,
	syncBookmarkViewChoice,
} from "src/features/palette/bookmarkViewChoice";
import {
	applyPropertyPageEdit,
	startPropertyEdit,
	type PropertyEditStep,
} from "src/features/properties/propertyPageEdit";
import type { PaletteHistoryControls } from "src/ui/PaletteHistoryControls";
import type { PaletteMenu } from "src/ui/paletteMenu";
import type { MenuChoice, PanelChoice } from "src/ui/panelChoice";
import type { PanelSwitch, PanelSwitchOptions } from "src/ui/panelSwitch";
import type { SuggestionPanelView } from "src/ui/suggestionPanel";
import { t } from "src/i18n";

type ResultView = SuggestionPanelView & { id?: string };

/**
 * パレットの外枠(モーダルと常駐のビュー)が、それぞれの描き方で応える操作。
 * 外枠ごとに違うのは、入力を書き換えた後の描き直し方と、閉じるかどうかだけ。
 */
export interface PaletteSurfaceHost {
	/** 入力欄を書き換え、カーソルを末尾に置いて、その入力で検索し直す。 */
	setInput(input: string): void;
	/** 一覧をすぐに空にして、検索中の表示にする。 */
	clearResults(): void;
	/** 同じ入力で検索し直す。keepResults なら、新しい結果が届くまで古い行を残す。 */
	refresh(options?: { keepResults?: boolean }): void;
	focusInput(): void;
	currentView(): SuggestionPanelView;
	selectedId(): string | undefined;
	restoreView(view: SuggestionPanelView, matches: (item: PaletteResult) => boolean): void;
	/** 操作の失敗など、利用者に短く知らせる文言を出す。 */
	showMessage(message: string): void;
	addSwitch(options: PanelSwitchOptions): PanelSwitch;
	updatePlaceholder(placeholder: string): void;
	setModeChip(chip?: PaletteRouteChrome["chip"]): void;
	setAttribute(name: string, value: string): void;
	/** ノートの操作の後に閉じる外枠(モーダル)だけが渡す。 */
	close?(): void;
	/** 除外ファイルのスイッチを切り替えた後、外枠の保存する状態を更新する。 */
	onIgnoredScopeChange?(value: boolean): void;
	/** 保存した検索の並べ替えを、検索セッションではなく外枠(表)が受け持つかどうか。 */
	ownsSavedSearchSorting?(search: SavedSearchState): boolean;
	/** 保存した検索を開いた後に、外枠が受け持つ並べ替えを適用する。 */
	applySavedSearchSorting?(search: SavedSearchState): void;
}

export interface PaletteSurfaceOptions {
	/** Home でモードの一覧を出すかどうか。ファイルだけのパレットと表では off。 */
	modeEntries: boolean;
}

/**
 * モーダルと常駐のビューが共有する、パレットの中での移動とオプションの部品。
 * Why: 同じ規則を2つの外枠に書くと、片方だけ直して挙動が食い違うため、ここに1つだけ置く。
 */
export class PaletteSurfaceController {
	historyControls?: PaletteHistoryControls;
	private homeView?: ResultView;
	private lastRoute?: PaletteRoute["kind"];
	private ignoredToggle?: PanelSwitch;
	private gitMatchToggle?: PanelSwitch;
	private auditKindChoice?: PanelChoice<AuditKind>;
	private bookmarkViewChoice?: PanelChoice<BookmarkView>;

	constructor(
		private readonly plugin: MyPalettePlugin,
		private readonly session: PaletteSearchSession,
		private readonly host: PaletteSurfaceHost,
		private readonly options: PaletteSurfaceOptions,
	) {}

	/** フッターのスイッチと、オプションのメニューの選択肢を作る。 */
	createControls(): void {
		this.ignoredToggle = this.host.addSwitch(
			ignoredToggleOptions(this.session.current.ignoredScope, (value) => {
				this.session.setIgnoredScope(value);
				this.host.onIgnoredScopeChange?.(value);
				this.host.refresh();
			}),
		);
		this.gitMatchToggle = this.host.addSwitch(
			gitMatchToggleOptions((matchesOnly) => {
				this.session.setGitShowAll(!matchesOnly);
				this.host.refresh();
			}),
		);
		this.auditKindChoice = createAuditKindChoice(this.plugin, () => {
			this.session.clearSavedAuditKind();
			this.host.refresh();
		});
		this.bookmarkViewChoice = createBookmarkViewChoice(this.plugin, () => {
			// Why: フラットビューにはグループの階層がないので、切り替えたら最上位の一覧へ戻す。
			this.session.leavePages();
			this.host.refresh();
		});
		this.syncControls(this.session.current);
	}

	dispose(): void {
		this.historyControls?.destroy();
		this.historyControls = undefined;
		this.ignoredToggle = undefined;
		this.gitMatchToggle = undefined;
		this.auditKindChoice = undefined;
		this.bookmarkViewChoice = undefined;
	}

	/** 検索の状態に合わせて、入力欄の飾りとオプションの表示を更新する。 */
	render(state: PaletteSearchState): void {
		const chrome = paletteRouteChrome(
			state,
			this.session.modeAlias,
			this.options.modeEntries,
			this.session.auditKind,
		);
		this.host.updatePlaceholder(chrome.placeholder);
		this.host.setModeChip(chrome.chip);
		this.host.setAttribute("data-route", state.route.kind);
		this.host.setAttribute("data-mode", state.mode);
		this.host.setAttribute("data-everything-scope", state.everythingScope);
		this.syncControls(state);
	}

	private syncControls(state: PaletteSearchState): void {
		syncIgnoredToggle(this.ignoredToggle, state.mode);
		syncGitMatchToggle(this.gitMatchToggle, state.route);
		syncAuditKindChoice(this.auditKindChoice, state.mode, this.session.auditKind);
		syncBookmarkViewChoice(
			this.bookmarkViewChoice,
			state.mode,
			this.plugin.settings.bookmark.view,
		);
	}

	/** 検索の範囲とスイッチの表示を、外から与えた値にそろえる。検索し直すのは呼び出し元。 */
	setIgnoredScope(value: boolean): void {
		this.session.setIgnoredScope(value);
		this.ignoredToggle?.set(value);
	}

	choices(): MenuChoice[] {
		const choices: MenuChoice[] = [];
		if (this.auditKindChoice) choices.push(this.auditKindChoice);
		if (this.bookmarkViewChoice) choices.push(this.bookmarkViewChoice);
		return choices;
	}

	/** オプションのメニューに、検索の保存と、ブックマークのモードの操作を加える。 */
	populateOptionActions(menu: PaletteMenu, savedSearch?: SavedSearchState): void {
		addSaveSearchAction(menu, this.plugin, savedSearch);
		const state = this.session.current;
		if (state.mode !== "bookmark") return;
		addBookmarkModeMenuItems({
			menu,
			plugin: this.plugin,
			groupPath: bookmarkGroupPathOf(state.route),
			onBookmarksChanged: () => this.host.refresh({ keepResults: true }),
			onNoteActionDone: this.host.close ? () => this.host.close?.() : undefined,
		});
	}

	/** Home から出る瞬間に、戻ったとき復元する一覧の位置を覚える。 */
	observeRoute(route: PaletteRoute): void {
		if (this.lastRoute === "home" && route.kind !== "home") this.rememberHomeView();
		this.lastRoute = route.kind;
	}

	forgetHomeView(): void {
		this.homeView = undefined;
	}

	/**
	 * 結果のうち、パレットを離れずに扱うもの(履歴、モード、保存した検索、コミット、グループ、
	 * プロパティ)を処理する。処理したら true。false なら、外枠が結果を開く。
	 */
	handleInPalette(result: PaletteResult, action: ActionKind): boolean {
		if (result.mode === "property") {
			if (action === "primary") void this.editProperty(result);
			return true;
		}
		if (result.mode === "search-history") {
			this.applySearchHistory(result);
			return true;
		}
		if (result.mode === "mode-entry") {
			this.enterMode(result);
			return true;
		}
		if (result.mode === "saved-search") {
			if (action === "primary") this.activateSavedSearch(result.search);
			return true;
		}
		if (action !== "primary") return false;
		if (result.mode === "git" && result.kind === "commit") {
			this.enterPage({ kind: "git-commit", commit: result }, result.id);
			return true;
		}
		if (isBookmarkGroupResult(result)) {
			this.enterBookmarkGroup(result);
			return true;
		}
		return false;
	}

	enterMode(result: ModeEntryResult): void {
		if (result.unavailable) return;
		if (this.session.current.route.kind === "home") this.rememberHomeView();
		this.session.enterMode(result.modeId);
		// 一覧は今すぐ空にする。遅いプロバイダーだと、Home の行が見えてしまうため。
		this.host.clearResults();
		this.host.setInput("");
		this.host.focusInput();
	}

	/** ツリービューのグループの中へ、同じパレットのまま入る。 */
	enterBookmarkGroup(result: BookmarkGroupResult): void {
		const page = bookmarkGroupPage(this.plugin.app, result);
		if (!page) {
			this.host.showMessage(t("bookmark.groupGone"));
			return;
		}
		this.enterPage(page, result.id);
	}

	private enterPage(page: PalettePage, id: string, input = ""): void {
		this.session.enterPage(page, { ...this.host.currentView(), id }, input);
		this.host.setInput(input);
		this.host.focusInput();
	}

	/**
	 * プロパティのキーの行ではそのキーのページへ入り、ページの行では値を書き込んでページに残る。
	 * Why: 編集のたびに別のモーダルを重ねず、Git のコミットと同じくパレットの中で行き来する。
	 */
	private async editProperty(result: PropertyResult | PropertyValueResult): Promise<void> {
		let step: PropertyEditStep;
		if (result.kind !== "value") step = await startPropertyEdit(this.plugin, result);
		else {
			const page = openPageOf(this.session.current.route);
			if (!result.edit || !isPropertyPage(page)) return;
			step = await applyPropertyPageEdit(this.plugin, page, result.edit);
		}
		if (step.type === "page") this.enterPage(step.page, result.id, step.input);
		else if (step.type === "back") this.returnFromPage();
	}

	/** 開いているページから1つ前へ戻る。戻るページがなければ false。 */
	returnFromPage(): boolean {
		const previous = this.session.returnFromPage();
		if (!previous) return false;
		this.host.restoreView(previous.view, (item) => item.id === previous.view.id);
		this.host.setInput(previous.input);
		this.host.focusInput();
		return true;
	}

	/** 入力を空にして Home に戻り、元の一覧位置を復元する。 */
	returnToHome(): void {
		this.session.returnToHome();
		const view = this.homeView;
		this.homeView = undefined;
		if (view) this.host.restoreView(view, (item) => item.id === view.id);
		this.host.setInput("");
		this.host.focusInput();
	}

	/** Esc と空の Backspace で、ページ、モード、Home の順に戻る。戻る先がなければ false。 */
	goBack(): boolean {
		if (this.returnFromPage()) return true;
		if (this.session.current.route.kind === "home") return false;
		this.returnToHome();
		return true;
	}

	applySearchHistory(result: Extract<PaletteResult, { mode: "search-history" }>): void {
		this.homeView = undefined;
		this.historyControls?.close();
		// 履歴はプレフィックス付きの形で保存する。Home がそれをモードに戻す。
		this.session.returnToHome();
		this.setIgnoredScope(Boolean(result.includeIgnored));
		this.host.setInput(this.plugin.formatSearchHistoryInput(result));
		this.host.focusInput();
	}

	private activateSavedSearch(search: SavedSearchState): void {
		const ownsSorting = this.host.ownsSavedSearchSorting?.(search) ?? false;
		const error = this.session.activateSavedSearch(search, !ownsSorting);
		if (error) {
			new Notice(error);
			return;
		}
		this.ignoredToggle?.set(search.includeIgnored);
		this.host.setInput(search.query);
		this.host.applySavedSearchSorting?.(search);
		this.host.focusInput();
	}

	private rememberHomeView(): void {
		if (this.homeView) return;
		this.homeView = { ...this.host.currentView(), id: this.host.selectedId() };
	}
}
