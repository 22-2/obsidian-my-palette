import { Notice, type App, type Menu } from "obsidian";
import { relative, isAbsolute, sep } from "node:path";
import type MyPalettePlugin from "src/main";
import type { GitFileResult } from "src/core/results";
import { getVaultRootPath } from "src/features/ignored-notes/ignoredPaths";
import type { PaletteMenu } from "src/ui/paletteMenu";
import { addFoldedCopyEntries, copyEntries, type CopyOperation } from "src/ui/copyOperations";
import { MENU_ACTIONS } from "src/ui/menuActions";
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

/** 1つのファイルの1つの版に対する、開く操作。複数のファイルをまとめては開けないので、1件のときだけ使う。 */
function gitOpenActions(
	plugin: MyPalettePlugin,
	result: GitFileResult,
	onDone?: () => void,
	hasSource = true,
): GitMenuAction[] {
	const { app } = plugin;
	const { change, commit, root } = result;
	const open: GitMenuAction[] = [];
	const add = (target: GitMenuAction[], title: string, icon: string, action: () => void) =>
		target.push({ title, icon, run: action });
	add(open, t("git.fileHistory"), "history", () => {
		onDone?.();
		run(async () => {
			const { openFileHistory } = await import("src/features/git/gitFileHistory");
			openFileHistory(plugin, result);
		});
	});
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
			const ref = contentReference(commit, change);
			await electron.shell.openExternal(await githubUrl(root, ref.hash, ref.path));
		}),
	);
	return open;
}

/**
 * 変更ファイルのコピー。選んだファイルが1件でも複数件でも、この定義から項目を出す。
 * 複数件では、ファイルごとの値を改行でつないでコピーする。
 * 内容や GitHub のリンクは、項目を選んだときに初めて読む。コミットの内容を指せないファイル
 * (親のない削除など)があっても、メニュー自体は組み立てられるようにする。
 */
export function gitCopyOperations(app: App): CopyOperation<GitFileResult>[] {
	const reference = ({ commit, change }: GitFileResult) => contentReference(commit, change);
	return [
		{
			action: { title: t("git.copyObsidian"), icon: "link", id: "copy-obsidian-link" },
			multipleAction: {
				title: t("git.copyObsidian.multiple"),
				icon: "link",
				id: "copy-obsidian-links",
			},
			value: (result) => {
				const ref = reference(result);
				return obsidianGitUri(app.vault.getName(), ref.hash, ref.path);
			},
		},
		{
			action: { title: t("git.copyContent"), icon: "copy", id: "copy-version-content" },
			multipleAction: {
				title: t("git.copyContent.multiple"),
				icon: "copy",
				id: "copy-version-contents",
			},
			value: (result) => {
				const ref = reference(result);
				return readVersion(result.root, ref.hash, ref.path);
			},
		},
		{
			action: { title: t("git.copyGithub"), icon: "github", id: "copy-github-link" },
			multipleAction: {
				title: t("git.copyGithub.multiple"),
				icon: "github",
				id: "copy-github-links",
			},
			value: (result) => {
				const ref = reference(result);
				return githubUrl(result.root, ref.hash, ref.path);
			},
		},
		{
			action: { title: t("git.copyPath"), icon: "copy", id: "copy-git-path" },
			multipleAction: {
				title: t("git.copyPath.multiple"),
				icon: "copy",
				id: "copy-git-paths",
			},
			value: (result) => result.change.path,
		},
		{
			// 同じコミットのファイルを選ぶと、ハッシュは重なって1行になる。
			action: { title: t("git.copyHash"), icon: "copy", id: "copy-commit-hash" },
			value: (result) => result.commit.hash,
		},
	];
}

/**
 * 変更ファイルのメニュー。1件なら開く操作とコピー、複数件なら選んだすべてのファイルに働くコピーだけを出す。
 * 開く・差分・復元などは1つのファイルの版に対する操作なので、複数件では出さない。
 */
export function populateGitFileMenu(
	menu: PaletteMenu,
	plugin: MyPalettePlugin,
	results: readonly GitFileResult[],
	activate: (result: GitFileResult) => void,
	onDone?: () => void,
): void {
	const single = results.length === 1 ? results[0] : undefined;
	if (single) {
		menu.addItem((item) =>
			item
				.setTitle(
					single.change.status.startsWith("D")
						? t("git.openDeleted")
						: t("git.openVersion"),
				)
				.setIcon("file-text")
				.onClick(() => activate(single)),
		);
	}
	addGitFileActions(menu, plugin, results, onDone);
}

function addGitFileActions(
	menu: PaletteMenu | Menu,
	plugin: MyPalettePlugin,
	results: readonly GitFileResult[],
	onDone?: () => void,
	hasSource = true,
): void {
	const single = results.length === 1 ? results[0] : undefined;
	if (single) {
		for (const action of gitOpenActions(plugin, single, onDone, hasSource))
			menu.addItem((item) =>
				item.setTitle(action.title).setIcon(action.icon).onClick(action.run),
			);
		menu.addSeparator();
	}
	addFoldedCopyEntries(
		menu,
		copyEntries(gitCopyOperations(plugin.app), results),
		MENU_ACTIONS.copy,
	);
}

/** Obsidian のタブメニューでも、一覧と同じ操作とコピーの分類を使う。 */
export function populateGitVersionPaneMenu(
	menu: Menu,
	plugin: MyPalettePlugin,
	result: GitFileResult,
	hasSource: boolean,
): void {
	menu.addSeparator();
	addGitFileActions(menu, plugin, [result], undefined, hasSource);
}

/**
 * Why: Obsidian は vault= で窓を選んだあと、vault を取り除いてからこの関数へ渡す。
 * そのため保管庫の名前は見ず、届いた窓が正しい保管庫であることに任せる。
 * ファイルは path ではなく file で受け取る（path は Obsidian が絶対パスとして扱う予約名）。
 */
export function registerGitProtocol(plugin: MyPalettePlugin): void {
	plugin.registerObsidianProtocolHandler("my-palette-git", (params) => {
		run(async () => {
			if (!params.commit || !params.file) throw new Error(t("git.invalidLink"));
			const root = await repositoryRoot(plugin.app);
			await showVersion(plugin.app, root, params.commit, params.file);
		});
	});
}
