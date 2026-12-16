import type { App } from "obsidian";
import type { FileSortPriorities, MyPaletteSettings } from "src/core/settingsModel";
import type { PaletteMode } from "src/core/results";
import { EverythingClient } from "src/features/search/everything/EverythingClient";
import { EverythingProvider } from "src/features/search/everything/EverythingProvider";
import { FileProvider } from "src/features/search/file/FileProvider";
import { CommandProvider } from "src/features/search/command/CommandProvider";
import { RelatedFileProvider } from "src/features/search/related/RelatedFileProvider";
import { HeadingProvider } from "src/features/search/heading/HeadingProvider";
import { BookmarkProvider } from "src/features/search/bookmark/BookmarkProvider";
import { SmartConnectionProvider } from "src/features/search/smart/SmartConnectionProvider";
import { TabProvider } from "src/features/search/tab/TabProvider";
import { PluginProvider } from "src/features/search/plugin/PluginProvider";
import { SnippetProvider } from "src/features/search/snippet/SnippetProvider";
import { TagProvider } from "src/features/tags/TagProvider";
import { PropertyProvider } from "src/features/properties/PropertyProvider";
import { AuditProvider } from "src/features/audit/AuditProvider";
import { GitProvider } from "src/features/git/GitProvider";
import type { PaletteProvider } from "src/core/PaletteProvider";
import {
	EMPTY_EXCLUDED_FOLDER_SOURCE,
	type ExcludedFolderSource,
} from "src/features/search/excludedFolders";
import type { FileUsageScoreSource } from "src/features/search/file/fileUsageHistory";
import type { BookmarkPinSource } from "src/features/search/bookmark/bookmarkPins";
import type { SavedSearches } from "src/features/palette/SavedSearches";

export interface PaletteProviderInstances {
	fileProvider: FileProvider;
	commandProvider: CommandProvider;
	everythingProvider: EverythingProvider;
	relatedFileProvider: RelatedFileProvider;
	bookmarkProvider: BookmarkProvider;
	smartConnectionProvider: SmartConnectionProvider;
	tabProvider: TabProvider;
	pluginProvider: PluginProvider;
	snippetProvider: SnippetProvider;
	tagProvider: TagProvider;
	auditProvider: AuditProvider;
	providers: Record<PaletteMode, PaletteProvider>;
}

interface ProviderFactoryOptions {
	vaultExtensions: () => string[];
	fileSortPriorities: () => FileSortPriorities;
	excludedFolders?: ExcludedFolderSource;
	demotedPriorFolders?: ExcludedFolderSource;
	/** ファイル検索で、ひらがなとカタカナを同じ文字として扱うかどうか。 */
	foldKana?: () => boolean;
	/** Obsidian で開けない拡張子のファイルを、ファイル検索から除くかどうか。 */
	openableFilesOnly?: () => boolean;
	recentCommandIds: () => string[];
	/** プロパティのモードのタグのページが、最近付けたタグを先に並べるために引く。 */
	recentTagIds?: () => readonly string[];
	everythingSettings: () => MyPaletteSettings["everything"];
	/** Vault 監査は対象の種類と除外設定を読み、このプラグインの除外フォルダーも使う。 */
	settings: () => MyPaletteSettings;
	fileUsageHistory?: FileUsageScoreSource;
	commandUsageHistory?: FileUsageScoreSource;
	/** ブックマークのモードが、ピン留め済みの行に印を付けるために引く。 */
	bookmarkPins?: BookmarkPinSource;
	savedSearches: SavedSearches;
}

/**
 * プロバイダーの生成は一か所にまとめる。プラグインのライフサイクルが、
 * モードの登録や依存関係の組み立てまで持たないようにするため。
 */
export function createPaletteProviders(
	app: App,
	everythingClient: EverythingClient,
	options: ProviderFactoryOptions,
): PaletteProviderInstances {
	const excludedFolders = options.excludedFolders ?? EMPTY_EXCLUDED_FOLDER_SOURCE;
	const fileProvider = new FileProvider(
		app,
		options.vaultExtensions,
		options.fileSortPriorities,
		options.fileUsageHistory,
		excludedFolders,
		options.demotedPriorFolders,
		options.foldKana,
		options.openableFilesOnly,
	);
	const commandProvider = new CommandProvider(
		app,
		options.recentCommandIds,
		options.commandUsageHistory,
	);
	const everythingProvider = new EverythingProvider(
		app,
		everythingClient,
		options.everythingSettings,
		excludedFolders,
		options.openableFilesOnly,
	);
	const relatedFileProvider = new RelatedFileProvider(app, excludedFolders);
	const bookmarkProvider = new BookmarkProvider(
		app,
		excludedFolders,
		() => options.settings().bookmark.view,
		options.bookmarkPins,
	);
	const smartConnectionProvider = new SmartConnectionProvider(app, excludedFolders);
	const tabProvider = new TabProvider(app);
	const pluginProvider = new PluginProvider(app);
	const snippetProvider = new SnippetProvider(app);
	const tagProvider = new TagProvider(app);
	const auditProvider = new AuditProvider(app, options.settings);
	return {
		fileProvider,
		commandProvider,
		everythingProvider,
		relatedFileProvider,
		bookmarkProvider,
		smartConnectionProvider,
		tabProvider,
		pluginProvider,
		snippetProvider,
		tagProvider,
		auditProvider,
		providers: {
			file: fileProvider,
			command: commandProvider,
			everything: everythingProvider,
			link: relatedFileProvider,
			backlink: relatedFileProvider,
			bookmark: bookmarkProvider,
			"saved-search": options.savedSearches,
			smart: smartConnectionProvider,
			tab: tabProvider,
			plugin: pluginProvider,
			snippet: snippetProvider,
			tag: tagProvider,
			property: new PropertyProvider(app, options.recentTagIds),
			heading: new HeadingProvider(app),
			audit: auditProvider,
			git: new GitProvider(app),
		},
	};
}
