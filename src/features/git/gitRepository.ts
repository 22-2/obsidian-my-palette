import type { App } from "obsidian";
import { getVaultRootPath } from "src/features/ignored-notes/ignoredPaths";
import { git } from "src/features/git/gitClient";

/**
 * Why: Windows では git の起動だけで数十ミリ秒かかる。検索のたびに起動しないよう、保管庫ごとに覚える。
 * 失敗は覚えず、次に聞かれたときに確かめ直す。
 */
const roots = new Map<string, Promise<string>>();

export function repositoryRoot(app: App): Promise<string> {
	const vault = getVaultRootPath(app);
	if (!vault) return Promise.reject(new Error("保管庫のフォルダーを取得できません。"));
	const cached = roots.get(vault);
	if (cached) return cached;
	const root = git(vault, ["rev-parse", "--show-toplevel"]).then((output) =>
		output.toString("utf8").trim(),
	);
	roots.set(vault, root);
	root.catch(() => roots.delete(vault));
	return root;
}
