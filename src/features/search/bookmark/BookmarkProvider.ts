import type { BookmarkEntry } from "src/core/bookmarkEntry";
import { TFile, type App } from "obsidian";
import {
	EMPTY_EXCLUDED_FOLDER_SOURCE,
	filterExcludedFolders,
	type ExcludedFolderSource,
} from "src/features/search/excludedFolders";
import type { BookmarkResult } from "src/core/results";
import type { PaletteProvider, PaletteSearchRequest } from "src/core/PaletteProvider";
import { searchFuzzyQuery } from "src/core/fuzzyQuery";
import { normalizeFrontmatterAliases } from "src/core/frontmatter";
import type { BookmarkView } from "src/core/bookmarkView";
import {
	BOOKMARK_PATH_SEPARATOR,
	getBookmarksInstance,
} from "src/features/search/bookmark/bookmarks";
import {
	bookmarkPinKey,
	EMPTY_BOOKMARK_PIN_SOURCE,
	type BookmarkPinSource,
} from "src/features/search/bookmark/bookmarkPins";
import {
	bookmarkChildren,
	bookmarkDescendants,
	bookmarkGroupTitles,
	bookmarkListAt,
	type BookmarkGroupPath,
	type BookmarkNode,
} from "src/features/search/bookmark/bookmarkTree";
import { ICONS } from "src/core/icons";
import { t } from "src/i18n";

/** 検索のたびに読む、ブックマークの表示形式。設定の変更を再起動なしで反映するため。 */
export type BookmarkViewSource = () => BookmarkView;

const FLAT_VIEW_SOURCE: BookmarkViewSource = () => "flat";

/**
 * コアのブックマークプラグインの木を読み、パレットが使える項目にして返す。
 * フラットビューはすべてを1つの一覧に並べ、ツリービューは入ったグループの直下だけを並べる。
 */
export class BookmarkProvider implements PaletteProvider<BookmarkResult> {
	constructor(
		private readonly app: App,
		private readonly excludedFolders: ExcludedFolderSource = EMPTY_EXCLUDED_FOLDER_SOURCE,
		private readonly view: BookmarkViewSource = FLAT_VIEW_SOURCE,
		private readonly pins: BookmarkPinSource = EMPTY_BOOKMARK_PIN_SOURCE,
	) {}

	async search({ query, bookmarkGroup }: PaletteSearchRequest): Promise<BookmarkResult[]> {
		const items = getBookmarksInstance(this.app)?.items ?? [];
		const results =
			this.view() === "tree"
				? this.treeResults(items, query, bookmarkGroup ?? [])
				: this.toResults(bookmarkDescendants(items, []), false, []);
		// search種別には紐づくファイルがないため、file種別のみ共通除外を適用する。
		const visible = filterExcludedFolders(this.excludedFolders, results, (result) =>
			result.kind === "file" ? result.file?.path : undefined,
		);
		if (!query.trim()) return visible;
		return searchFuzzyQuery(query, visible, [
			(result) => result.primary,
			(result) => result.secondary,
		]).map(({ obj }) => obj);
	}

	/**
	 * 入力が空なら、入ったグループの直下。入力があれば、そのグループ以下のすべて(グループも含む)から探す。
	 * Why: 直下だけを絞り込むと、深い階層の項目を探すために1段ずつ入る必要が出るため。
	 */
	private treeResults(
		items: readonly BookmarkEntry[],
		query: string,
		scope: BookmarkGroupPath,
	): BookmarkResult[] {
		const list = bookmarkListAt(items, scope);
		const scopeTitles = bookmarkGroupTitles(items, scope);
		if (!list || !scopeTitles) throw new Error(t("bookmark.groupGone"));
		const nodes = query.trim()
			? bookmarkDescendants(list, scope)
			: bookmarkChildren(list, scope);
		return this.toResults(nodes, true, scopeTitles);
	}

	/** `rootTitles` は、最上位から探索の起点のグループまでのタイトル。ピン留めの鍵に使う。 */
	private toResults(
		nodes: readonly BookmarkNode[],
		includeGroups: boolean,
		rootTitles: readonly string[],
	): BookmarkResult[] {
		return nodes.flatMap((node) => this.toResult(node, includeGroups, rootTitles));
	}

	private toResult(
		{ entry: item, path, trail }: BookmarkNode,
		includeGroups: boolean,
		rootTitles: readonly string[],
	): BookmarkResult[] {
		const label = item.title || item.path || item.query || t("bookmark.untitled");
		const display = [...trail, label].join(BOOKMARK_PATH_SEPARATOR);
		const pinKey = bookmarkPinKey(item, [...rootTitles, ...trail, label]);
		const pinned = pinKey !== undefined && this.pins.has(pinKey);
		if (item.type === "group") {
			if (!includeGroups) return [];
			return [
				{
					id: `bookmark:group:${path.join(".")}`,
					mode: "bookmark",
					primary: display,
					secondary: t("bookmark.group.count", { count: item.items?.length ?? 0 }),
					icon: ICONS.folder,
					kind: "group",
					entry: item,
					groupPath: path,
					pinKey,
					pinned,
				},
			];
		}
		if (item.type === "file" && item.path) {
			const file = this.app.vault.getAbstractFileByPath(item.path);
			if (!(file instanceof TFile)) return [];
			// Why: ファイル検索と同じく、別名を名前の横に並べる。別名でも見つかり、なぜ見つかったかも分かる。
			const frontmatter = this.app.metadataCache.getFileCache(file)?.frontmatter;
			const aliases = normalizeFrontmatterAliases(frontmatter?.aliases ?? frontmatter?.alias);
			return [
				{
					id: `bookmark:file:${item.path}:${display}`,
					mode: "bookmark",
					primary: [display, ...aliases].join(" / "),
					secondary: item.path,
					icon: ICONS.bookmark,
					kind: "file",
					file,
					entry: item,
					pinKey,
					pinned,
				},
			];
		}
		if (item.type === "search" && item.query) {
			return [
				{
					id: `bookmark:search:${item.query}:${display}`,
					mode: "bookmark",
					primary: display,
					secondary: item.query,
					icon: ICONS.search,
					kind: "search",
					query: item.query,
					entry: item,
					pinKey,
					pinned,
				},
			];
		}
		return [];
	}
}
