import { Notice, type App } from "obsidian";
import { relative, isAbsolute, sep } from "node:path";
import type MyPalettePlugin from "src/main";
import type { GitFileResult } from "src/core/results";
import { getVaultRootPath } from "src/features/ignored-notes/ignoredPaths";
import type { PaletteMenu } from "src/ui/paletteMenu";
import { copyPathToClipboard } from "src/ui/pathClipboard";
import {
	contentReference,
	git,
	githubFileUri,
	obsidianGitUri,
	readVersion,
} from "src/features/git/gitClient";
import { repositoryRoot } from "src/features/git/gitRepository";
import { GIT_VERSION_VIEW, openGitVersion } from "src/features/git/gitVersionOpening";
import { openGitDiff } from "src/features/git/gitDiffOpening";
import { gitDiffState } from "src/features/git/gitDiffState";
import { restoreGitFile } from "src/features/git/restoreGitFile";
import { t } from "src/i18n";

declare const electron: { shell: { openExternal(url: string): Promise<void> } };

async function showVersion(
	app: App,
	root: string,
	hash: string,
	path: string,
	preview = false,
): Promise<void> {
	await readVersion(root, hash, path);
	const leaf = preview
		? (app.workspace
				.getLeavesOfType(GIT_VERSION_VIEW)
				.find((item) => item.view.getState().preview === true) ??
			app.workspace.getLeaf("tab"))
		: app.workspace.getLeaf("tab");
	await openGitVersion(leaf, hash, path, preview);
}

export async function openGitFile(app: App, result: GitFileResult, preview = false): Promise<void> {
	const ref = contentReference(result.commit, result.change);
	await showVersion(app, result.root, ref.hash, ref.path, preview);
}

function run(action: () => Promise<void>): void {
	void action().catch(
		(error: unknown) => new Notice(error instanceof Error ? error.message : String(error)),
	);
}

async function githubUrl(root: string, hash: string, path: string): Promise<string> {
	const remote = (await git(root, ["remote", "get-url", "origin"])).toString("utf8").trim();
	const url = githubFileUri(remote, hash, path);
	if (!url) throw new Error(t("git.noGithub"));
	return url;
}

export function populateGitFileMenu(
	menu: PaletteMenu,
	plugin: MyPalettePlugin,
	result: GitFileResult,
	activate: () => void,
	onDone?: () => void,
): void {
	const { app } = plugin;
	const { change, commit, root } = result;
	const ref = contentReference(commit, change);
	const add = (target: PaletteMenu, title: string, icon: string, action: () => void) =>
		target.addItem((entry) => entry.setTitle(title).setIcon(icon).onClick(action));
	add(
		menu,
		change.status.startsWith("D") ? t("git.openDeleted") : t("git.openVersion"),
		"file-text",
		activate,
	);
	add(menu, t("git.diff"), "git-compare", () =>
		run(async () => {
			await openGitDiff(
				app.workspace.getLeaf("tab"),
				gitDiffState(commit.hash, commit.parents, change),
			);
			onDone?.();
		}),
	);
	add(menu, t("git.restoreCopy"), "file-plus", () =>
		run(async () => {
			const file = await restoreGitFile(app, result);
			await app.workspace.getLeaf("tab").openFile(file);
			onDone?.();
		}),
	);
	const vault = getVaultRootPath(app);
	if (vault) {
		const local = relative(vault, `${root}/${change.path}`);
		if (local !== ".." && !local.startsWith(`..${sep}`) && !isAbsolute(local)) {
			const current = app.vault.getFileByPath(local.replaceAll("\\", "/"));
			if (current)
				add(menu, t("git.openCurrent"), "file", () =>
					run(async () => {
						await app.workspace.getLeaf(false).openFile(current);
						onDone?.();
					}),
				);
		}
	}
	add(menu, t("git.openGithub"), "github", () =>
		run(async () => {
			await electron.shell.openExternal(await githubUrl(root, ref.hash, ref.path));
		}),
	);
	menu.addSeparator();
	let copyMenu!: PaletteMenu;
	menu.addItem((item) => {
		copyMenu = item.setTitle(t("git.copy")).setIcon("copy").setAccessKey("C").setSubmenu();
	});
	add(
		copyMenu,
		t("git.copyObsidian"),
		"link",
		() => void copyPathToClipboard(obsidianGitUri(app.vault.getName(), ref.hash, ref.path)),
	);
	add(copyMenu, t("git.copyContent"), "copy", () =>
		run(async () => {
			await copyPathToClipboard(await readVersion(root, ref.hash, ref.path));
		}),
	);
	add(copyMenu, t("git.copyGithub"), "github", () =>
		run(async () => {
			await copyPathToClipboard(await githubUrl(root, ref.hash, ref.path));
		}),
	);
	add(copyMenu, t("git.copyPath"), "copy", () => void copyPathToClipboard(change.path));
	add(copyMenu, t("git.copyHash"), "copy", () => void copyPathToClipboard(commit.hash));
}

export function registerGitProtocol(plugin: MyPalettePlugin): void {
	plugin.registerObsidianProtocolHandler("my-palette-git", (params) => {
		run(async () => {
			if (params.vault !== plugin.app.vault.getName() || !params.commit || !params.path)
				throw new Error(t("git.invalidLink"));
			const root = await repositoryRoot(plugin.app);
			await showVersion(plugin.app, root, params.commit, params.path);
		});
	});
}
