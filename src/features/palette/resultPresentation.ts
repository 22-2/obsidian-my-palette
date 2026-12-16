import { TFile, type App } from "obsidian";
import { emptyFileLabel } from "src/features/audit/noteEmptiness";
import {
	getVaultFullPath,
	isAbsolutePathUserIgnored,
} from "src/features/ignored-notes/ignoredPaths";
import { isMarkdownPath } from "src/core/externalFiles";
import { compactPath } from "src/core/pathDisplay";
import type { PaletteResult } from "src/core/results";
import type { SelectionItem } from "src/ui/selectionModal";
import { gitStatusTone } from "src/features/git/gitStatusTone";
import type { CopyablePaths } from "src/ui/pathClipboard";
import { t } from "src/i18n";

export interface PaletteResultPresentationOptions {
	openExternalMarkdownInObsidian: boolean;
	pinned?: boolean;
}

const MAX_VISIBLE_MATCHED_METADATA = 3;

/** ファイルのセレクターが、検索の一致を説明するメタデータを同じ形で表示するよう共有する。 */
export function matchedMetadataPresentation(
	tags: readonly string[],
	keywords: readonly string[] = [],
	properties: readonly string[] = [],
): Pick<SelectionItem, "tags" | "tagsTitle"> {
	// プロパティの条件は利用者が明示した絞り込みなので、その根拠を先頭に出す。
	const metadata = [...properties, ...tags, ...keywords];
	if (metadata.length === 0) return {};
	const visible = metadata.slice(0, MAX_VISIBLE_MATCHED_METADATA);
	if (metadata.length > MAX_VISIBLE_MATCHED_METADATA)
		visible.push(`+${metadata.length - MAX_VISIBLE_MATCHED_METADATA}`);
	const title =
		keywords.length > 0 || properties.length > 0
			? [
					properties.length > 0
						? t("palette.matched.properties", { properties: properties.join("\n") })
						: "",
					tags.length > 0 ? t("palette.matched.tags", { tags: tags.join(" ") }) : "",
					keywords.length > 0
						? t("palette.matched.keywords", { keywords: keywords.join(", ") })
						: "",
				]
					.filter(Boolean)
					.join("\n")
			: tags.join(" ");
	return { tags: visible, tagsTitle: title };
}

/**
 * 検索結果の表示の方針をモーダルの外に置く。表示の書式を変えるたびに、検索のライフサイクルと
 * キーボードのイベント処理まで触らなくて済むようにするため。
 */
export function toPaletteSelectionItem(
	app: App,
	result: PaletteResult,
	options: PaletteResultPresentationOptions,
): SelectionItem {
	if (result.mode === "git" && result.kind === "commit" && result.matchedPaths?.length) {
		const paths = result.matchedPaths;
		const names = paths.map((path) => path.split("/").at(-1) ?? path);
		const visible = paths
			.slice(0, 2)
			.map((path, index) =>
				names.indexOf(names[index]) === names.lastIndexOf(names[index])
					? names[index]
					: path,
			);
		if (paths.length > visible.length)
			visible.push(t("git.files.moreMatches", { count: paths.length - visible.length }));
		return {
			label: result.primary,
			description: result.secondary,
			icon: result.icon,
			tags: visible,
			tagsTitle: paths.join("\n"),
		};
	}
	if (result.mode === "git" && result.kind === "file")
		return {
			label: result.primary,
			description: result.secondary,
			icon: result.icon,
			badge: result.change.status,
			badgeTone: gitStatusTone(result.change.status),
		};
	if (result.mode === "mode-entry") {
		return {
			label: result.primary,
			description: result.unavailable ? t("mode.unavailable") : result.secondary,
			icon: result.icon,
			pinned: options.pinned,
			shortcut: result.alias,
			disabled: result.unavailable,
		};
	}
	if (result.mode === "search-history") {
		return {
			label: result.primary,
			description: result.secondary,
			icon: result.icon,
		};
	}
	const isExternalMarkdown =
		result.mode === "everything" &&
		result.kind === "file" &&
		isMarkdownPath(result.absolutePath) &&
		(!result.vaultPath ||
			!(app.vault.getAbstractFileByPath(result.vaultPath) instanceof TFile));
	const ignoredMarkdownPath =
		result.mode === "file" && result.ignored
			? getVaultFullPath(app, result.vaultPath)
			: undefined;
	const isIgnoredMarkdown =
		typeof ignoredMarkdownPath === "string" && isMarkdownPath(ignoredMarkdownPath);
	const everythingOpensInCode =
		result.mode === "everything" &&
		(isAbsolutePathUserIgnored(app, result.absolutePath) ||
			(Boolean(result.vaultPath) &&
				!(app.vault.getAbstractFileByPath(result.vaultPath ?? "") instanceof TFile)));
	const usesPath = result.mode === "file" || result.mode === "everything";
	const matchedMetadata =
		result.mode === "file"
			? matchedMetadataPresentation(
					result.matchedTags ?? [],
					result.matchedKeywords ?? [],
					result.matchedProperties ?? [],
				)
			: {};
	return {
		label: result.primary,
		pinned: options.pinned || (result.mode === "bookmark" && result.pinned === true),
		description: usesPath ? compactPath(result.secondary) : result.secondary,
		descriptionTitle: usesPath ? result.secondary : undefined,
		icon: result.icon,
		...matchedMetadata,
		badge:
			isExternalMarkdown || isIgnoredMarkdown
				? options.openExternalMarkdownInObsidian
					? // Why: ここで重要なのは、ファイルが Vault の外にあることであり、
						// どのネイティブのビューがそれを描画するかではない。
						t("palette.badge.outsideVault")
					: t("palette.badge.externalEditor")
				: result.mode === "smart"
					? `${Math.round(result.score * 100)}%`
					: result.mode === "file" && result.ignored
						? t("palette.badge.externalEditor")
						: everythingOpensInCode
							? t("palette.badge.externalEditor")
							: result.mode === "everything" && result.kind === "folder"
								? t("palette.badge.folder")
								: // Why: 名前の横の印は見えたままになる。パスの文字列は切り詰められる。
									result.mode === "audit" && result.kind === "empty-files"
									? emptyFileLabel(result.mocOnly)
									: result.mode === "heading"
										? `H${result.level}`
										: undefined,
	};
}

/**
 * パスのコピーの操作は、パレットのメニューとほかのファイルのセレクターで共有する。
 * そのためパスの選び方は、モーダルではなく表示の方針のそばに置く。
 */
export function getCopyablePaths(
	app: App,
	result: Exclude<PaletteResult, { mode: "command" | "search-history" | "mode-entry" }>,
): CopyablePaths {
	// Everything のフォルダーは移動できる結果だが、ファイルのパス操作を出すのはファイルの結果だけ。
	if (result.mode === "everything") {
		return result.kind === "file"
			? {
					fileName: fileNameOf(result.vaultPath ?? result.absolutePath),
					relativePath: result.vaultPath,
					absolutePath: result.absolutePath,
				}
			: {};
	}
	const file = "file" in result ? result.file : undefined;
	if (result.mode === "file")
		return {
			fileName: fileNameOf(result.vaultPath),
			relativePath: result.vaultPath,
			absolutePath: getVaultFullPath(app, result.vaultPath) ?? undefined,
		};
	if (result.mode === "plugin")
		return {
			fileName: fileNameOf(result.vaultPath),
			relativePath: result.vaultPath,
			absolutePath: result.absolutePath,
		};
	if (result.mode === "snippet")
		return {
			fileName: fileNameOf(result.vaultPath),
			relativePath: result.vaultPath,
			absolutePath: result.absolutePath,
		};
	if (result.mode === "audit" && result.kind === "empty-folders")
		return {
			fileName: fileNameOf(result.folderPath),
			relativePath: result.folderPath,
			absolutePath: getVaultFullPath(app, result.folderPath) ?? undefined,
		};
	if (!file) return {};
	return {
		fileName: fileNameOf(file.path),
		relativePath: file.path,
		absolutePath: getVaultFullPath(app, file.path) ?? undefined,
	};
}

export function isCopyablePaletteResult(
	result: PaletteResult,
): result is Exclude<PaletteResult, { mode: "command" | "search-history" | "mode-entry" }> {
	return (
		result.mode !== "command" &&
		result.mode !== "search-history" &&
		result.mode !== "mode-entry"
	);
}

function fileNameOf(path: string): string {
	return path.split(/[\\/]/).at(-1) ?? path;
}
