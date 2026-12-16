import type { WorkspaceLeaf } from "obsidian";
import type { GitChange, GitCommit } from "src/features/git/gitClient";

export interface GitVersionSource {
	commit: Pick<GitCommit, "hash" | "parents">;
	change: GitChange;
}

export const GIT_VERSION_VIEW = "my-palette-git-version";

export async function openGitVersion(
	leaf: WorkspaceLeaf,
	hash: string,
	path: string,
	preview = false,
	source?: GitVersionSource,
	active = true,
): Promise<void> {
	await leaf.setViewState({
		type: GIT_VERSION_VIEW,
		active,
		state: { hash, path, preview, source },
	});
	if (active) await leaf.view.app.workspace.revealLeaf(leaf);
}
