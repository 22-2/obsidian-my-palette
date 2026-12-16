import { TFile, type App } from "obsidian";
import {
	getVaultRootPath,
	isUserIgnoredPath,
	vaultPathFromAbsolute,
} from "src/features/ignored-notes/ignoredPaths";
import {
	EMPTY_EXCLUDED_FOLDER_SOURCE,
	isExcludedFolder,
	type ExcludedFolderSource,
} from "src/features/search/excludedFolders";
import type { MyPaletteSettings } from "src/core/settingsModel";
import type { EverythingResult } from "src/core/results";
import { EverythingClient } from "src/features/search/everything/EverythingClient";
import type { PaletteProvider, PaletteSearchRequest } from "src/core/PaletteProvider";
import { buildEverythingQuery } from "src/features/search/everything/everythingQuery";
import { isExtensionOpenable } from "src/platform/obsidianInternals";
import { t } from "src/i18n";

export class EverythingProvider implements PaletteProvider<EverythingResult> {
	constructor(
		private readonly app: App,
		private readonly client: EverythingClient,
		private readonly settings: () => MyPaletteSettings["everything"],
		private readonly excludedFolders: ExcludedFolderSource = EMPTY_EXCLUDED_FOLDER_SOURCE,
		private readonly openableFilesOnly: () => boolean = () => false,
	) {}
	async search({
		query,
		signal,
		everythingScope: scope = "vault",
		sorting,
	}: PaletteSearchRequest): Promise<EverythingResult[]> {
		const vaultRoot = getVaultRootPath(this.app);
		if (!vaultRoot) throw new Error(t("everything.noVaultFolder"));
		const settings = this.settings();
		const vaultExtensions = new Set(
			settings.vaultExtensions.map((extension) => extension.toLocaleLowerCase()),
		);
		// フォルダー検索は、現在のノートの隣にあるどのファイルも見つけることを目的とする。
		// Vault 専用の拡張子の設定が、役立つ Markdown 以外のファイルを隠してはいけない。
		const extensions = scope === "directory" ? [] : settings.vaultExtensions;
		const scopedQuery = buildEverythingQuery(vaultRoot, scope, extensions, query);
		const results = await this.client.search(scopedQuery, settings, signal, 500, sorting);
		return results
			.flatMap((result): EverythingResult[] => {
				if (result.kind !== "file") return [];
				const vaultPath = vaultPathFromAbsolute(this.app, result.absolutePath);
				if (vaultPath === null) return [];
				if (isExcludedFolder(this.excludedFolders, vaultPath)) return [];
				if (scope === "vault") {
					if (isUserIgnoredPath(this.app, vaultPath) || hasHiddenSegment(vaultPath))
						return [];
					const file = this.app.vault.getAbstractFileByPath(vaultPath);
					if (
						!(file instanceof TFile) ||
						(vaultExtensions.size > 0 &&
							!vaultExtensions.has(file.extension.toLocaleLowerCase()))
					)
						return [];
				}
				// Why: 「除外ファイルを表示」はフォルダー範囲の検索に切り替わるので、開けない
				// 拡張子の判定は範囲によらず行う。拡張子の一覧は、フォルダー範囲では使わない。
				if (
					this.openableFilesOnly() &&
					!isExtensionOpenable(this.app, extensionOf(vaultPath))
				)
					return [];
				return [{ ...result, vaultPath, scope }];
			})
			.slice(0, settings.maxResults);
	}
}

function hasHiddenSegment(vaultPath: string): boolean {
	return vaultPath.split("/").some((segment) => segment.startsWith("."));
}

/** パスの最後の名前から拡張子を取る。先頭だけのドットと拡張子のない名前は空になる。 */
function extensionOf(vaultPath: string): string {
	const name = vaultPath.split("/").at(-1) ?? "";
	const dot = name.lastIndexOf(".");
	return dot > 0 ? name.slice(dot + 1) : "";
}
