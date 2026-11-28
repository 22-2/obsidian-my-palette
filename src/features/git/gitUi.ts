import { Notice, type App, type Menu } from "obsidian";
import { relative, isAbsolute, sep } from "node:path";
import type MyPalettePlugin from "src/main";
import type { GitFileResult } from "src/core/results";
import { getVaultRootPath } from "src/features/ignored-notes/ignoredPaths";
import type { PaletteMenu } from "src/ui/paletteMenu";
import { copyPathToClipboard } from "src/ui/copyOperations";
import {
	contentReference,
	git,
	githubFileUri,
	obsidianGitUri,
	readVersion,
} from "src/features/git/gitClient";
import { repositoryRoot } from "src/features/git/gitRepository";
import {
	GIT_VERSION_VIEW,
	openGitVersion,
	type GitVersionSource,
} from "src/features/git/gitVersionOpening";
import { openGitDiff } from "src/features/git/gitDiffOpening";
import { gitDiffState } from "src/features/git/gitDiffState";
import { restoreGitFile } from "src/features/git/restoreGitFile";
import { t } from "src/i18n";

declare const electron: {
	shell: { openExternal(url: string): Promise<void>; openPath(path: string): Promise<string> };
};

async function showVersion(
	app: App,
	root: string,
	hash: string,
	path: string,
	preview = false,
	source?: GitVersionSource,
	active = true,
): Promise<void> {
	await readVersion(root, hash, path);
	const previousLeaf = active ? undefined : app.workspace.getMostRecentLeaf();
	const leaf = preview
		? (app.workspace
				.getLeavesOfType(GIT_VERSION_VIEW)
				.find((item) => item.view.getState().preview === true) ??
			app.workspace.getLeaf("tab"))
		: app.workspace.getLeaf("tab");
	await openGitVersion(leaf, hash, path, preview, source, active);
	if (previousLeaf && app.workspace.getMostRecentLeaf() === leaf)
		app.workspace.setActiveLeaf(previousLeaf, { focus: false });
}

export async function openGitFile(
	app: App,
	result: GitFileResult,
	preview = false,
	active = true,
): Promise<void> {
	const ref = contentReference(result.commit, result.change);
	await showVersion(
		app,
		result.root,
		ref.hash,
		ref.path,
		preview,
		{
			commit: { hash: result.commit.hash, parents: result.commit.parents },
			change: result.change,
		},
		active,
	);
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

interface GitMenuAction {
	title: string;
	icon: string;
	run: () => void;
}

function gitFileActions(
	plugin: MyPalettePlugin,
	result: GitFileResult,
	onDone?: () => void,
	hasSource = true,
): { open: GitMenuAction[]; copy: GitMenuAction[] } {
	const { app } = plugin;
	const { change, commit, root } = result;
	const ref = contentReference(commit, change);
	const open: GitMenuAction[] = [];
	const copy: GitMenuAction[] = [];
	const add = (target: GitMenuAction[], title: string, icon: string, action: () => void) =>
		target.push({ title, icon, run: action });
	if (hasSource)
		add(open, t("git.diff"), "git-compare", () =>
			run(async () => {
				await openGitDiff(
					app.workspace.getLeaf("tab"),
					gitDiffState(commit.hash, commit.parents, change),
				);
				onDone?.();
			}),
		);
	add(open, t("git.restoreCopy"), "file-plus", () =>
		run(async () => {
			const path = await restoreGitFile(result);
			if (path.toLowerCase().endsWith(".md"))
				await plugin.openExternalMarkdown(path, "alternate");
			else {
				const error = await electron.shell.openPath(path);
				if (error) throw new Error(error);
			}
			onDone?.();
		}),
	);
	const vault = getVaultRootPath(app);
	if (vault) {
		const local = relative(vault, `${root}/${change.path}`);
		if (local !== ".." && !local.startsWith(`..${sep}`) && !isAbsolute(local)) {
			const current = app.vault.getFileByPath(local.replaceAll("\\", "/"));
			if (current)
				add(open, t("git.openCurrent"), "file", () =>
					run(async () => {
						await app.workspace.getLeaf(false).openFile(current);
						onDone?.();
					}),
				);
		}
	}
	add(open, t("git.openGithub"), "github", () =>
		run(async () => {
			await electron.shell.openExternal(await githubUrl(root, ref.hash, ref.path));
		}),
	);
	add(
		copy,
		t("git.copyObsidian"),
		"link",
		() => void copyPathToClipboard(obsidianGitUri(app.vault.getName(), ref.hash, ref.path)),
	);
	add(copy, t("git.copyContent"), "copy", () =>
		run(async () => {
			await copyPathToClipboard(await readVersion(root, ref.hash, ref.path));
		}),
	);
	add(copy, t("git.copyGithub"), "github", () =>
		run(async () => {
			await copyPathToClipboard(await githubUrl(root, ref.hash, ref.path));
		}),
	);
	add(copy, t("git.copyPath"), "copy", () => void copyPathToClipboard(change.path));
	add(copy, t("git.copyHash"), "copy", () => void copyPathToClipboard(commit.hash));
	return { open, copy };
}

export function populateGitFileMenu(
	menu: PaletteMenu,
	plugin: MyPalettePlugin,
	result: GitFileResult,
	activate: () => void,
	onDone?: () => void,
): void {
	menu.addItem((item) =>
		item
			.setTitle(
				result.change.status.startsWith("D") ? t("git.openDeleted") : t("git.openVersion"),
			)
			.setIcon("file-text")
			.onClick(activate),
	);
	const actions = gitFileActions(plugin, result, onDone);
	for (const action of actions.open)
		menu.addItem((item) =>
			item.setTitle(action.title).setIcon(action.icon).onClick(action.run),
		);
	menu.addSeparator();
	let copyMenu!: PaletteMenu;
	menu.addItem((item) => {
		copyMenu = item.setTitle(t("git.copy")).setIcon("copy").setAccessKey("C").setSubmenu();
	});
	for (const action of actions.copy)
		copyMenu.addItem((item) =>
			item.setTitle(action.title).setIcon(action.icon).onClick(action.run),
		);
}

/** Obsidian のタブメニューには、サブメニューを使わず同じ操作を並べる。 */
export function populateGitVersionPaneMenu(
	menu: Menu,
	plugin: MyPalettePlugin,
	result: GitFileResult,
	hasSource: boolean,
): void {
	const actions = gitFileActions(plugin, result, undefined, hasSource);
	menu.addSeparator();
	for (const action of [...actions.open, ...actions.copy])
		menu.addItem((item) =>
			item.setTitle(action.title).setIcon(action.icon).onClick(action.run),
		);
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
