import type { TFile } from "obsidian";
import { auditPlaceholder } from "src/features/audit/auditKinds";
import {
	supportsIncludeIgnored,
	usesSourceNote,
	type EverythingScope,
	type PaletteMode,
	type PaletteResult,
	type ParsedInput,
	type PaletteModeId,
	type AuditKind,
} from "src/core/results";
import type MyPalettePlugin from "src/main";
import type { SavedSearchState } from "src/core/savedSearches";
import { getSearchHistoryCategory } from "src/features/palette/inputParser";
import {
	availableModes,
	findPaletteMode,
	getPaletteMode,
	isModeIntegrationOn,
	isModeIntegrationReady,
	matchPaletteModes,
	paletteModeAlias,
	parseDirectModeEntry,
} from "src/core/modes";
import {
	isPropertyKeyResult,
	type GitCommitResult,
	type ModeEntryResult,
	type PropertyPage,
} from "src/core/results";
import type { PaletteProvider, PaletteSearchRequest } from "src/core/PaletteProvider";
import { t } from "src/i18n";
import { ICONS } from "src/core/icons";
import {
	BOOKMARK_PATH_SEPARATOR,
	getBookmarksInstance,
} from "src/features/search/bookmark/bookmarks";
import { bookmarkGroupPathByTitles } from "src/features/search/bookmark/bookmarkTree";
import { sortHomeItems } from "src/features/palette/homeItems";
import {
	isPaletteSortableMode,
	isSearchSortedMode,
	pinnedBookmarksFirst,
	sortPaletteResults,
	type PaletteSort,
	type PaletteSortMode,
} from "src/core/paletteSorting";

const HOME_MODE_IDS: readonly PaletteModeId[] = ["notes", "commands", "bookmarks", "tags"];

/** パレットを開くときに、最初に入れるモード。 */
export const FIXED_PALETTE_MODES = [
	"file",
	"link",
	"backlink",
	"bookmark",
	"smart",
	"tab",
] as const satisfies readonly PaletteMode[];

export type FixedPaletteMode = (typeof FIXED_PALETTE_MODES)[number];

export function isFixedPaletteMode(value: unknown): value is FixedPaletteMode {
	return (FIXED_PALETTE_MODES as readonly unknown[]).includes(value);
}

/**
 * 移動できるパレットの現在位置。Home は、ファイルの上にモードの一覧を出す(`modeEntries` が off でない限り)。
 * モードは、接頭辞なしで1つのプロバイダーを表示する。
 */
export type PaletteRoute =
	| { kind: "home" }
	| { kind: "other" }
	| { kind: "mode"; modeId: PaletteModeId; page?: PalettePage };

export type PalettePage =
	| { kind: "git-commit"; commit: GitCommitResult; showAll?: boolean }
	/**
	 * ブックマークのツリービューで入ったグループ。`path` は最上位からのインデックス、`titles` は表示用。
	 * Why: 位置で辿れば同名のグループを区別できる。タイトルは入力欄の表示にだけ使う。
	 */
	| { kind: "bookmark-group"; path: readonly number[]; titles: readonly string[] }
	| PropertyPage;

/** いま開いているページ。モードの中でページに入っていなければ undefined。 */
export function openPageOf(route: PaletteRoute): PalettePage | undefined {
	return route.kind === "mode" ? route.page : undefined;
}

/** プロパティのキーを編集するページかどうか。 */
export function isPropertyPage(page: PalettePage | undefined): page is PropertyPage {
	return page?.kind === "property-value" || page?.kind === "property-new";
}

/** 開いているページから決まる、プロバイダーへの検索の条件。 */
function pageSearchOptions(
	page: PalettePage | undefined,
): Pick<PaletteSearchRequest, "gitCommit" | "gitShowAll" | "bookmarkGroup" | "propertyPage"> {
	const gitPage = page?.kind === "git-commit" ? page : undefined;
	return {
		gitCommit: gitPage?.commit,
		gitShowAll: gitPage?.showAll,
		bookmarkGroup: page?.kind === "bookmark-group" ? page.path : undefined,
		propertyPage: isPropertyPage(page) ? page : undefined,
	};
}

export interface PaletteNavigationFrame {
	route: PaletteRoute;
	input: string;
	view: { activeIndex: number; scrollTop: number; id?: string };
}

export type RecordableSearch = {
	query: string;
	category: ReturnType<typeof getSearchHistoryCategory>;
	includeIgnored: boolean;
};

export interface PaletteSearchState {
	input: string;
	query: string;
	mode: PaletteMode;
	everythingScope: EverythingScope;
	/** スイッチの値。モードが Obsidian の除外ファイルの範囲に対応している場所でだけ効く。 */
	ignoredScope: boolean;
	/** 現在の検索が実際に Obsidian の除外ファイルを含むかどうか。 */
	includeIgnored: boolean;
	results: PaletteResult[];
	resultCount: number;
	hasModeEntries: boolean;
	error?: string;
	/** プロバイダーの検索が進行中かどうか。モードによらず、結果が届くまで true。 */
	loading: boolean;
	route: PaletteRoute;
}

export interface PaletteSearchSessionOptions {
	initialInput?: string;
	/** 最初に入るモード。Esc を押すと、そこから Home に戻る。 */
	fixedMode?: FixedPaletteMode;
	initialRoute?: PaletteRoute;
	initialNavigation?: readonly PaletteNavigationFrame[];
	sourceFile?: TFile;
	/** 一緒に編集するノート。プロパティのモードだけが読む。 */
	sourceFiles?: readonly TFile[];
	includeIgnored?: boolean;
	/** Home はファイルの上にモードの一覧を出す。ファイルだけのパレットと表では off にする。 */
	modeEntries?: boolean;
	onStateChange?: (state: PaletteSearchState) => void;
	/** モーダルのホストは、連携の設定が変わったときに、自分の候補の一覧を更新する。 */
	onModesChange?: () => void;
	/** 候補の描画をホストが管理する場合、プロバイダーの更新後もホストから検索を始める。 */
	onProviderChange?: () => void;
}

/**
 * パレットの入力からプロバイダーへの流れを、UI のホストとは独立に持つ。モーダルと
 * 常駐のワークスペースビューは、キャンセル・履歴・古い結果の扱いを共有しなければならない。
 * その規則をここに置くことで、2つの外枠の検索の挙動が少しずつ食い違うのを防ぐ。
 */
export class PaletteSearchSession {
	private generation = 0;
	private controller?: AbortController;
	private historyCommittedGeneration = -1;
	private disposed = false;
	private readonly listsModes: boolean;
	private route: PaletteRoute = { kind: "home" };
	/** ブックマークのモードに入った直後で、最後に見たグループへ入るかどうかをまだ決めていない。 */
	private pendingBookmarkResume = false;
	private readonly navigation: PaletteNavigationFrame[] = [];
	private sourceFile?: TFile;
	private readonly sourceFiles?: readonly TFile[];
	private readonly onStateChange?: (state: PaletteSearchState) => void;
	private readonly onProviderChange?: () => void;
	private state: PaletteSearchState;
	private readonly stopReadinessUpdates: () => void;
	/** 今のモードのプロバイダーの購読。結果が裏で変わったら、古い行を残したまま検索し直す。 */
	private watched?: { provider: PaletteProvider; stop: () => void };
	private readonly sortingByMode = new Map<PaletteSortMode, PaletteSort>();
	private savedAuditKind?: AuditKind;
	private savedSources?: readonly TFile[];
	private unsortedResults: PaletteResult[] = [];

	constructor(
		private readonly plugin: MyPalettePlugin,
		{
			initialInput = "",
			fixedMode,
			initialRoute,
			initialNavigation,
			sourceFile,
			sourceFiles,
			includeIgnored = false,
			modeEntries = false,
			onStateChange,
			onModesChange,
			onProviderChange,
		}: PaletteSearchSessionOptions = {},
	) {
		this.listsModes = modeEntries;
		const definition = fixedMode ? findPaletteMode(fixedMode) : undefined;
		if (initialRoute) this.route = initialRoute;
		else if (definition) this.route = { kind: "mode", modeId: definition.id };
		if (definition && !initialRoute) this.plugin.homeItems?.record(`mode:${definition.id}`);
		this.pendingBookmarkResume = !initialRoute && definition?.id === "bookmarks";
		if (initialNavigation) this.navigation.push(...initialNavigation);
		this.sourceFile = sourceFile;
		this.sourceFiles = sourceFiles;
		this.onStateChange = onStateChange;
		this.onProviderChange = onProviderChange;
		const parsed = this.parse(initialInput, includeIgnored);
		this.state = {
			input: initialInput,
			query: parsed.query,
			mode: parsed.mode,
			everythingScope: this.scopeOf(parsed),
			ignoredScope: includeIgnored,
			includeIgnored: includeIgnored && supportsIncludeIgnored(parsed.mode),
			results: [],
			resultCount: 0,
			hasModeEntries: false,
			loading: false,
			route: this.route,
		};
		this.stopReadinessUpdates = plugin.integrationAvailability.subscribe(() => {
			queueMicrotask(() => {
				if (this.disposed || this.route.kind === "mode") return;
				if (onModesChange) onModesChange();
				else void this.search(this.state.input, { keepResults: true });
			});
		});
		void plugin.integrationAvailability.refresh();
	}

	/** Home からモードに入る。入力にはクエリだけが残る。 */
	enterMode(modeId: PaletteModeId | "other", query = ""): void {
		this.savedAuditKind = undefined;
		this.savedSources = undefined;
		this.navigation.length = 0;
		this.route = modeId === "other" ? { kind: "other" } : { kind: "mode", modeId };
		if (modeId !== "other") this.plugin.homeItems?.record(`mode:${modeId}`);
		this.pendingBookmarkResume = modeId === "bookmarks";
		this.state = { ...this.state, input: query, route: this.route };
	}

	/** モードを抜け、空の Home に戻る。 */
	returnToHome(): void {
		this.savedAuditKind = undefined;
		this.savedSources = undefined;
		this.navigation.length = 0;
		this.route = { kind: "home" };
		this.pendingBookmarkResume = false;
		this.state = { ...this.state, input: "", route: this.route };
	}

	/** 階層をすべて抜けて、モードの最上位の一覧へ戻る。入力は残す。表示形式を切り替えたときに使う。 */
	leavePages(): void {
		if (this.route.kind !== "mode" || !this.route.page) return;
		this.navigation.length = 0;
		this.route = { kind: "mode", modeId: this.route.modeId };
		this.state = { ...this.state, route: this.route };
	}

	/** 現在位置を保存し、同じモード内の次の一覧へ進む。`input` は次の一覧の最初の入力。 */
	enterPage(page: PalettePage, view: PaletteNavigationFrame["view"], input = ""): void {
		if (this.route.kind !== "mode") return;
		this.navigation.push({ route: this.route, input: this.state.input, view });
		this.route = { ...this.route, page };
		this.state = { ...this.state, input, route: this.route };
	}

	/** 一致したファイルとコミットの全ファイルを切り替える。 */
	setGitShowAll(showAll: boolean): void {
		if (
			this.route.kind !== "mode" ||
			this.route.page?.kind !== "git-commit" ||
			!this.route.page.commit.matchedPaths?.length
		)
			return;
		this.route = { ...this.route, page: { ...this.route.page, showAll } };
		this.state = { ...this.state, route: this.route };
	}

	/** 一段前の入力と行の位置を返す。検索自体はホストが再開する。 */
	returnFromPage(): PaletteNavigationFrame | undefined {
		const previous = this.navigation.pop();
		if (!previous) return undefined;
		this.route = previous.route;
		this.state = { ...this.state, input: previous.input, route: this.route };
		return previous;
	}

	get navigationFrames(): readonly PaletteNavigationFrame[] {
		return this.navigation;
	}

	/**
	 * モードのエイリアスを付けた入力。保存する場合や、ほかのパレットへ検索を渡す場合に使う。
	 * 復元すると、`エイリアス + Space` で同じモードに入る。
	 */
	get prefixedInput(): string {
		return this.rawInput(this.state.input);
	}

	get modeAlias(): string | undefined {
		return this.route.kind === "mode"
			? paletteModeAlias(this.route.modeId, this.plugin.settings.modes)
			: undefined;
	}

	get current(): PaletteSearchState {
		return this.state;
	}

	get input(): string {
		return this.state.input;
	}

	get auditKind(): AuditKind {
		return this.savedAuditKind ?? this.plugin.settings.audit.kind;
	}

	clearSavedAuditKind(): void {
		this.savedAuditKind = undefined;
	}

	get savedSourceFiles(): readonly TFile[] | undefined {
		return this.savedSources;
	}

	captureSavedSearch(
		sorting = this.getSorting(),
		tableSorting?: SavedSearchState["tableSorting"],
	): SavedSearchState | undefined {
		const { input: query, includeIgnored, route, mode } = this.state;
		if (route.kind === "other" || (route.kind === "mode" && route.page)) return undefined;
		const modeId = route.kind === "mode" ? route.modeId : "notes";
		if (modeId === "saved-searches") return undefined;
		if (route.kind === "home" && !query.trim() && !includeIgnored && !sorting) return undefined;
		return {
			modeId,
			query,
			includeIgnored,
			sorting,
			tableSorting,
			auditKind: modeId === "audit" ? this.auditKind : undefined,
			sourcePaths: usesSourceNote(mode) ? this.currentSourcePaths() : undefined,
		};
	}

	private currentSourcePaths(): string[] | undefined {
		const sources = this.savedSources ?? this.sourceFiles;
		if (sources?.length) return sources.map(({ path }) => path);
		const source = this.sourceFile ?? this.plugin.app.workspace.getActiveFile();
		if (source) return [source.path];
	}

	/** 保存時のエイリアスは使わず、準備ができているモードにだけ戻す。 */
	activateSavedSearch(search: SavedSearchState, applySorting = true): string | undefined {
		const { modeId, query, includeIgnored, sorting, auditKind } = search;
		const modes = availableModes(
			this.plugin.settings,
			this.plugin.integrationAvailability.current,
		);
		if (modeId !== "notes" && !modes[modeId].enabled) return t("savedSearches.unavailable");
		const sources = search.sourcePaths?.map((path) =>
			this.plugin.app.vault.getFileByPath(path),
		);
		if (sources?.some((file) => !file)) return t("savedSearches.sourceUnavailable");
		this.enterMode(modeId, query);
		// 保存した最上位の検索を、最後に開いたブックマークのグループへ移さない。
		this.pendingBookmarkResume = false;
		this.setIgnoredScope(includeIgnored);
		this.savedAuditKind = auditKind;
		this.savedSources = sources?.filter((file): file is TFile => file != null);
		const { mode } = getPaletteMode(modeId);
		if (isPaletteSortableMode(mode)) {
			if (applySorting && sorting) this.sortingByMode.set(mode, sorting);
			else this.sortingByMode.delete(mode);
		}
	}

	getSorting(): PaletteSort | undefined {
		return isPaletteSortableMode(this.state.mode)
			? this.sortingByMode.get(this.state.mode)
			: undefined;
	}

	/** 現在のモードだけに並べ替えを適用する。未指定なら provider 本来の順序に戻す。 */
	setSorting(sorting?: PaletteSort): void {
		const mode = this.state.mode;
		if (!isPaletteSortableMode(mode)) return;
		if (sorting) this.sortingByMode.set(mode, sorting);
		else this.sortingByMode.delete(mode);
		if (isSearchSortedMode(mode)) {
			// 検索の側で並べ替えるので、手元の結果は並べ直さずに検索をやり直す。
			void this.search(this.state.input, { keepResults: true });
			return;
		}
		this.state = {
			...this.state,
			results: pinnedBookmarksFirst(
				sortPaletteResults(this.plugin.app, this.unsortedResults, sorting),
			),
		};
		this.emit();
	}

	/**
	 * 次の検索で使う、Obsidian の除外ファイルの範囲を切り替える。モーダルは自分の更新で結果を描くので、
	 * ホストが自分で検索をやり直す。
	 */
	setIgnoredScope(value: boolean): void {
		this.state = { ...this.state, ignoredScope: value };
	}

	/** UI の外枠を作り直さずに、元のノートに依存するモードが使うノートを更新する。 */
	setSourceFile(sourceFile?: TFile): void {
		if (this.sourceFile?.path === sourceFile?.path) return;
		this.sourceFile = sourceFile;
		if (this.savedSources) return;
		if (usesSourceNote(this.state.mode)) void this.search(this.state.input);
	}

	/** プロバイダーの新しい検索を始め、古い入力の結果は捨てる。 */
	async search(
		input = this.state.input,
		options: { keepResults?: boolean } = {},
	): Promise<PaletteResult[]> {
		if (this.disposed) return [];
		this.controller?.abort();
		const generation = ++this.generation;
		this.historyCommittedGeneration = -1;
		input = this.applyDirectModeEntry(input);
		this.resumeBookmarkGroup(input);
		this.rememberBookmarkGroup();
		const parsed = this.parse(input);
		const includeIgnored = this.includesIgnored(parsed);
		// Why: バックグラウンドの再読み込み(自動保存、メタデータの変更)は同じ入力を再実行する。
		// 先に一覧を空にすると、表示全体が一瞬空になってしまう。新しい結果が1回の描画で置き換えるまで、
		// 古い行を画面に残す。
		const keepResults = options.keepResults === true && input === this.state.input;
		if (!keepResults) this.unsortedResults = [];
		this.state = {
			...this.state,
			input,
			query: parsed.query,
			mode: parsed.mode,
			everythingScope: this.scopeOf(parsed),
			includeIgnored,
			...(keepResults ? {} : { results: [], resultCount: 0, hasModeEntries: false }),
			error: undefined,
			loading: true,
			route: this.route,
		};
		this.emit();

		// 履歴は、結果の一覧がフォーカスを受け取ったときに記録する。検索の流れから外しておくと、
		// 入力するだけでは履歴が作られないようにできる。

		const delay = parsed.mode === "everything" ? this.plugin.settings.everything.debounceMs : 0;
		if (delay) await new Promise((resolve) => window.setTimeout(resolve, delay));
		if (this.disposed || generation !== this.generation) return [];

		this.controller = new AbortController();
		const provider =
			this.route.kind === "other" ? undefined : this.plugin.providers[parsed.mode];
		this.watchProvider(provider);
		try {
			const providerResults = !provider
				? []
				: await provider.search({
						mode: parsed.mode,
						query: parsed.query,
						signal: this.controller.signal,
						everythingScope: this.scopeOf(parsed),
						includeIgnored,
						auditKind: this.savedAuditKind,
						sourceFile: this.savedSources?.[0] ?? this.sourceFile,
						sourceFiles: this.savedSources ?? this.sourceFiles,
						...pageSearchOptions(openPageOf(this.route)),
						sorting:
							isPaletteSortableMode(parsed.mode) && isSearchSortedMode(parsed.mode)
								? this.sortingByMode.get(parsed.mode)
								: undefined,
					});
			if (this.disposed || generation !== this.generation) return [];
			this.unsortedResults = [...this.modeEntries(input), ...providerResults];
			let results = pinnedBookmarksFirst(
				sortPaletteResults(
					this.plugin.app,
					this.unsortedResults,
					isPaletteSortableMode(parsed.mode)
						? this.sortingByMode.get(parsed.mode)
						: undefined,
				),
			);
			if (this.listsModes && this.route.kind === "home" && this.plugin.homeItems)
				results = sortHomeItems(
					results,
					this.plugin.homeItems.pinned,
					this.plugin.homeItems.recents,
				);
			if (this.disposed || generation !== this.generation) return [];
			this.state = {
				...this.state,
				results,
				resultCount: results.length,
				hasModeEntries: results.some((item) => item.mode === "mode-entry"),
				error: undefined,
				loading: false,
			};
			this.emit();
			return results;
		} catch (error) {
			if (
				this.disposed ||
				generation !== this.generation ||
				(error instanceof DOMException && error.name === "AbortError")
			)
				return [];
			if (parsed.mode === "everything")
				this.plugin.integrationAvailability.markEverythingUnavailable();
			this.state = {
				...this.state,
				results: [],
				resultCount: 0,
				hasModeEntries: false,
				error: error instanceof Error ? error.message : String(error),
				loading: false,
			};
			this.emit();
			return [];
		}
	}

	setInput(input: string): void {
		void this.search(input);
	}

	getSearchHistoryContext(input = this.state.input): RecordableSearch {
		const parsed = this.parse(input);
		return {
			query: parsed.query,
			category:
				openPageOf(this.route)?.kind === "git-commit"
					? "git-changes"
					: getSearchHistoryCategory(parsed),
			includeIgnored: this.includesIgnored(parsed),
		};
	}

	getRecordableSearch(input = this.state.input): RecordableSearch | undefined {
		if (this.route.kind === "mode" && this.route.page) return undefined;
		const search = this.getSearchHistoryContext(input);
		return search.query.trim() ? search : undefined;
	}

	commitCurrentSearch(): void {
		if (this.historyCommittedGeneration === this.generation) return;
		const search = this.getRecordableSearch();
		if (!search) return;
		this.historyCommittedGeneration = this.generation;
		this.plugin.recordSearch(search.query, search.category, search.includeIgnored);
	}

	dispose(): void {
		if (this.disposed) return;
		this.disposed = true;
		this.generation += 1;
		this.controller?.abort();
		this.stopReadinessUpdates();
		this.watchProvider(undefined);
	}

	private watchProvider(provider: PaletteProvider | undefined): void {
		if (this.watched?.provider === provider) return;
		this.watched?.stop();
		this.watched = undefined;
		if (!provider?.subscribe) return;
		const stop = provider.subscribe(() => {
			if (this.disposed) return;
			if (this.onProviderChange) this.onProviderChange();
			else void this.search(this.state.input, { keepResults: true });
		});
		this.watched = { provider, stop };
	}

	private parse(input: string, ignoredScope = this.state.ignoredScope): ParsedInput {
		if (this.route.kind !== "mode") return { raw: input, mode: "file", query: input };
		const { mode } = getPaletteMode(this.route.modeId);
		const everythingScope = mode === "everything" && ignoredScope ? "directory" : "vault";
		return { raw: input, mode, query: input, everythingScope };
	}

	/** Home では、「エイリアス + Space」(打ち込んだものでも貼り付けたものでも)がそのモードに入る。 */
	private applyDirectModeEntry(input: string): string {
		if (this.route.kind !== "home") return input;
		const entry = parseDirectModeEntry(
			input,
			availableModes(this.plugin.settings, this.plugin.integrationAvailability.current),
		);
		if (!entry) return input;
		this.route = { kind: "mode", modeId: entry.modeId };
		this.pendingBookmarkResume = entry.modeId === "bookmarks";
		this.plugin.homeItems?.record(`mode:${entry.modeId}`);
		return entry.query;
	}

	/**
	 * ツリービューで「最後に見たグループから始める」が有効なら、ブックマークのモードに入った直後に、
	 * そのグループへ入る。入った直後の検索で1回だけ行い、Esc では最上位へ戻れる。
	 */
	private resumeBookmarkGroup(input: string): void {
		if (!this.pendingBookmarkResume) return;
		this.pendingBookmarkResume = false;
		const { route } = this;
		const { bookmark } = this.plugin.settings;
		if (route.kind !== "mode" || route.modeId !== "bookmarks" || route.page) return;
		if (bookmark.view !== "tree" || !bookmark.resumeGroup) return;
		const { path, titles } = bookmarkGroupPathByTitles(
			getBookmarksInstance(this.plugin.app)?.items ?? [],
			bookmark.lastGroup,
		);
		if (path.length === 0) return;
		this.navigation.push({ route, input, view: { activeIndex: 0, scrollTop: 0 } });
		this.route = { ...route, page: { kind: "bookmark-group", path, titles } };
	}

	/** いま見ているグループを覚える。閉じたあとの次のパレットが、同じグループから始められるように。 */
	private rememberBookmarkGroup(): void {
		const { route } = this;
		const { bookmark } = this.plugin.settings;
		if (route.kind !== "mode" || route.modeId !== "bookmarks") return;
		if (bookmark.view !== "tree" || !bookmark.resumeGroup) return;
		const titles = route.page?.kind === "bookmark-group" ? [...route.page.titles] : [];
		const unchanged =
			titles.length === bookmark.lastGroup.length &&
			titles.every((title, index) => title === bookmark.lastGroup[index]);
		if (unchanged) return;
		bookmark.lastGroup = titles;
		void this.plugin.saveSettings();
	}

	/** 接頭辞付きの形。覚えた入力が同じモードで開き直せるようにする。 */
	private rawInput(input: string): string {
		const alias = this.modeAlias;
		return alias === undefined ? input : `${alias} ${input}`;
	}

	private modeEntries(input: string): ModeEntryResult[] {
		if (!this.listsModes || this.route.kind === "mode") return [];
		const { settings, integrationAvailability } = this.plugin;
		const modes = Object.fromEntries(
			Object.entries(settings.modes).map(([id, mode]) => [
				id,
				{
					...mode,
					enabled: mode.enabled && isModeIntegrationOn(id as PaletteModeId, settings),
				},
			]),
		) as typeof settings.modes;
		const matched = matchPaletteModes(input, modes);
		const definitions =
			this.route.kind === "other"
				? matched.filter(({ id }) => !HOME_MODE_IDS.includes(id))
				: matched;
		const entries: ModeEntryResult[] = definitions.map((definition) => ({
			id: `mode:${definition.id}`,
			mode: "mode-entry",
			modeId: definition.id,
			unavailable: !isModeIntegrationReady(definition.id, integrationAvailability.current),
			alias: paletteModeAlias(definition.id, modes),
			primary: definition.title,
			secondary: definition.subtitle,
			icon: definition.icon,
		}));
		return entries;
	}

	private includesIgnored(parsed: ParsedInput): boolean {
		return this.state.ignoredScope && supportsIncludeIgnored(parsed.mode);
	}

	private scopeOf(parsed: ParsedInput): EverythingScope {
		return ("everythingScope" in parsed ? parsed.everythingScope : undefined) ?? "vault";
	}

	private emit(): void {
		this.onStateChange?.(this.state);
	}
}

export interface PaletteRouteChrome {
	placeholder: string;
	chip?: { icon: string; label: string; title: string };
}

export function palettePageFooter(route: PaletteRoute): string | undefined {
	if (route.kind !== "mode" || route.page?.kind !== "git-commit") return undefined;
	const { commit } = route.page;
	const footer = t(
		commit.matchedPaths?.length && !route.page.showAll
			? "git.files.matchedFooter"
			: "git.files.footer",
		{ hash: commit.hash.slice(0, 8), subject: commit.primary },
	);
	if (!commit.matchedPaths?.length) return footer;
	return `${footer} · ${t(route.page.showAll ? "git.files.showingAll" : "git.files.showingMatches")}`;
}

/** モーダルと常駐のワークスペースビューが共有する、入力欄の装飾。 */
export function paletteRouteChrome(
	state: Pick<PaletteSearchState, "route" | "mode">,
	alias: string | undefined,
	modeEntries: boolean,
	auditKind?: AuditKind,
): PaletteRouteChrome {
	if (state.route.kind === "mode") {
		const definition = getPaletteMode(state.route.modeId);
		if (state.route.page?.kind === "git-commit") {
			const commit = state.route.page.commit;
			return {
				placeholder: t("git.files.placeholder"),
				chip: {
					icon: definition.icon,
					label: `${alias ?? ""} › ${commit.hash.slice(0, 8)}`,
					title: commit.primary,
				},
			};
		}
		if (isPropertyPage(state.route.page)) {
			const { key } = state.route.page;
			return {
				placeholder:
					state.route.page.kind === "property-new"
						? t("property.placeholder.kind", { key })
						: t("property.page.placeholder", { key }),
				chip: {
					icon: definition.icon,
					label: `${alias ?? ""} › ${key}`,
					title: key,
				},
			};
		}
		if (state.route.page?.kind === "bookmark-group") {
			const { titles } = state.route.page;
			return {
				placeholder: t("bookmark.group.placeholder", {
					path: titles.join(BOOKMARK_PATH_SEPARATOR),
				}),
				chip: {
					icon: definition.icon,
					label: `${alias ?? ""}${BOOKMARK_PATH_SEPARATOR}${titles.at(-1) ?? ""}`,
					title: [definition.title, ...titles].join(BOOKMARK_PATH_SEPARATOR),
				},
			};
		}
		return {
			// Why: Vault 監査は、オプションのメニューで種類を切り替えるので、入力欄にその名前を出す。
			placeholder:
				definition.id === "audit" && auditKind
					? auditPlaceholder(auditKind)
					: definition.placeholder,
			chip: { icon: definition.icon, label: alias ?? "", title: definition.title },
		};
	}
	if (state.route.kind === "other")
		return {
			placeholder: t("mode.other.placeholder"),
			chip: {
				icon: ICONS.expand,
				label: t("mode.other.title"),
				title: t("mode.other.title"),
			},
		};
	return {
		placeholder: modeEntries
			? t("palette.placeholder.homeSearch")
			: palettePlaceholder(state.mode),
	};
}

/** プロパティの種類だけを見出しとして表示する。 */
export function paletteSectionOf(
	_state: Pick<PaletteSearchState, "route" | "hasModeEntries"> | undefined,
	result: PaletteResult,
): string | undefined {
	return isPropertyKeyResult(result) ? result.section : undefined;
}

/** 数字キーの 1〜9 が指す、表示順の行番号。 */
export function paletteDigitRows(
	_route: PaletteRoute | undefined,
	items: readonly PaletteResult[],
): number[] {
	return items.map((_, index) => index);
}

export function palettePlaceholder(mode: PaletteMode): string {
	return mode === "link"
		? t("palette.placeholder.link")
		: mode === "backlink"
			? t("palette.placeholder.backlink")
			: mode === "bookmark"
				? t("palette.placeholder.bookmark")
				: mode === "smart"
					? t("palette.placeholder.smart")
					: mode === "tab"
						? t("palette.placeholder.tab")
						: mode === "plugin"
							? t("palette.placeholder.plugin")
							: mode === "snippet"
								? t("palette.placeholder.snippet")
								: mode === "property"
									? t("palette.placeholder.property")
									: mode === "tag"
										? t("palette.placeholder.tag")
										: mode === "heading"
											? t("mode.headings.placeholder")
											: t("palette.placeholder.files");
}
