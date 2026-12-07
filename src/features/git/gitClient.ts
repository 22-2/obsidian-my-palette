import { execFile } from "node:child_process";
import { promisify } from "node:util";

const exec = promisify(execFile);
const HASH = /^(?:[0-9a-f]{40}|[0-9a-f]{64})$/;

export interface GitCommit {
	hash: string;
	parents: string[];
	date: string;
	author: string;
	subject: string;
}

export interface GitChange {
	status: string;
	path: string;
	oldPath?: string;
}

export async function git(cwd: string, args: string[], signal?: AbortSignal): Promise<Buffer> {
	const { stdout } = await exec("git", ["-c", "core.quotepath=false", ...args], {
		cwd,
		encoding: "buffer",
		maxBuffer: 32 * 1024 * 1024,
		timeout: 30_000,
		windowsHide: true,
		signal,
		env: { ...process.env, GIT_TERMINAL_PROMPT: "0", GIT_OPTIONAL_LOCKS: "0" },
	});
	return stdout;
}

export async function listCommits(root: string, signal?: AbortSignal): Promise<GitCommit[]> {
	const output = await git(
		root,
		[
			"log",
			"--branches",
			"--remotes",
			"--tags",
			"HEAD",
			"--date-order",
			"-z",
			"--format=%H%x00%P%x00%aI%x00%an%x00%s",
		],
		signal,
	);
	const fields = output.toString("utf8").split("\0");
	const commits: GitCommit[] = [];
	for (let i = 0; i + 4 < fields.length; i += 5) {
		const [hash, parents, date, author, subject] = fields.slice(i, i + 5);
		if (HASH.test(hash))
			commits.push({
				hash,
				parents: parents ? parents.split(" ") : [],
				date,
				author,
				subject,
			});
	}
	return commits;
}

/** 指定したパスに変更があるコミットを、通常の履歴と同じ参照の範囲から探す。 */
export async function listCommitsForPath(
	root: string,
	pattern: string,
	signal?: AbortSignal,
): Promise<Set<string>> {
	const output = await git(
		root,
		[
			"log",
			"--branches",
			"--remotes",
			"--tags",
			"HEAD",
			"--full-history",
			"-m",
			"--format=%H",
			"--",
			`*${pattern}*`,
		],
		signal,
	);
	return new Set(
		output
			.toString("utf8")
			.split(/\r?\n/)
			.filter((hash) => HASH.test(hash)),
	);
}

/** 差分に一致するパスをコミットごとに返す。マージは各親との差分を合わせる。 */
export async function listChangedPaths(
	root: string,
	condition: { change: string } | { file: string },
	signal?: AbortSignal,
): Promise<Map<string, Set<string>>> {
	const args = [
		"log",
		"--branches",
		"--remotes",
		"--tags",
		"HEAD",
		"--full-history",
		"-m",
		"--no-ext-diff",
		"--no-textconv",
		"--name-status",
		"-z",
		"--format=%x00%H%x00",
	];
	if ("change" in condition) {
		// -G は拡張正規表現なので、検索語は正規表現ではなく文字列として渡す。
		const escaped = condition.change.replace(/[\\.^$*+?()[\]{}|]/g, "\\$&");
		if (/[\r\n\0]/.test(escaped)) throw new Error("変更内容の検索語に改行は使えません。");
		args.push(`-G${escaped}`);
	} else args.push("--", `*${condition.file}*`);
	const fields = (await git(root, args, signal)).toString("utf8").split("\0");
	const commits = new Map<string, Set<string>>();
	let current: Set<string> | undefined;
	let firstStatus = false;
	for (let i = 0; i < fields.length;) {
		if (fields[i] === "" && HASH.test(fields[i + 1] ?? "") && fields[i + 2] === "") {
			const hash = fields[i + 1];
			current = commits.get(hash) ?? new Set<string>();
			commits.set(hash, current);
			firstStatus = true;
			i += 3;
			continue;
		}
		let status = fields[i++];
		if (!status) continue;
		if (firstStatus && status.startsWith("\n")) status = status.slice(1);
		firstStatus = false;
		const path = fields[i++];
		if (!current || !path || !/^[A-Z][0-9]*$/.test(status))
			throw new Error("変更ファイルの検索結果を読み取れません。");
		current.add(path);
		if (status.startsWith("R") || status.startsWith("C")) {
			const renamed = fields[i++];
			if (!renamed) throw new Error("変更ファイルの検索結果を読み取れません。");
			current.add(renamed);
		}
	}
	return commits;
}

/** 指定した版から遡り、名前変更前のパスも含めて各変更を返す。 */
export async function listFileHistory(
	root: string,
	hash: string,
	path: string,
	signal?: AbortSignal,
): Promise<{ commit: GitCommit; change: GitChange }[]> {
	validateHash(hash);
	if (!path || path.includes("\0")) throw new Error("ファイルパスが正しくありません。");
	const output = await git(
		root,
		[
			"--literal-pathspecs",
			"log",
			"--follow",
			"--name-status",
			"-z",
			"-M",
			"--format=%H%x00%P%x00%aI%x00%an%x00%s",
			hash,
			"--",
			path,
		],
		signal,
	);
	const fields = output.toString("utf8").split("\0");
	const history: { commit: GitCommit; change: GitChange }[] = [];
	for (let i = 0; i + 6 < fields.length;) {
		const [id, parents, date, author, subject, rawStatus, first] = fields.slice(i, i + 7);
		if (!HASH.test(id) || !first) break;
		const status = rawStatus.replace(/^\n/, "");
		i += 7;
		const renamed = status.startsWith("R") || status.startsWith("C");
		const changedPath = renamed ? fields[i++] : first;
		if (!changedPath) break;
		history.push({
			commit: { hash: id, parents: parents ? parents.split(" ") : [], date, author, subject },
			change: renamed
				? { status, path: changedPath, oldPath: first }
				: { status, path: first },
		});
	}
	return history;
}

export async function listChanges(
	root: string,
	commit: Pick<GitCommit, "hash" | "parents">,
	signal?: AbortSignal,
): Promise<GitChange[]> {
	validateHash(commit.hash);
	const parent = commit.parents[0];
	if (parent) validateHash(parent);
	const args = parent
		? ["diff", "--no-ext-diff", "--name-status", "-z", "-M", parent, commit.hash, "--"]
		: ["diff-tree", "--root", "--no-commit-id", "-r", "--name-status", "-z", "-M", commit.hash];
	const fields = (await git(root, args, signal)).toString("utf8").split("\0");
	const changes: GitChange[] = [];
	for (let i = 0; i < fields.length && fields[i];) {
		const status = fields[i++];
		const first = fields[i++];
		if (!first) break;
		if (status.startsWith("R") || status.startsWith("C")) {
			const path = fields[i++];
			if (path) changes.push({ status, path, oldPath: first });
		} else changes.push({ status, path: first });
	}
	return changes;
}

export function contentReference(
	commit: Pick<GitCommit, "hash" | "parents">,
	change: GitChange,
): { hash: string; path: string } {
	if (change.status.startsWith("D")) {
		if (!commit.parents[0]) throw new Error("削除前のコミットがありません。");
		return { hash: commit.parents[0], path: change.path };
	}
	return { hash: commit.hash, path: change.path };
}

export function validateHash(hash: string): void {
	if (!HASH.test(hash)) throw new Error("コミットハッシュが正しくありません。");
}

export async function readVersionBytes(root: string, hash: string, path: string): Promise<Buffer> {
	validateHash(hash);
	if (!path || path.includes("\0")) throw new Error("ファイルパスが正しくありません。");
	return git(root, ["show", "--no-textconv", `${hash}:${path}`]);
}

export async function readVersion(root: string, hash: string, path: string): Promise<string> {
	const data = await readVersionBytes(root, hash, path);
	if (data.includes(0)) throw new Error("バイナリーファイルはテキストとして表示できません。");
	return new TextDecoder("utf-8", { fatal: true }).decode(data);
}

/**
 * Obsidian は `path` を絶対パスの予約名として扱い、保管庫を探してしまう。
 * リポジトリからの相対パスは `file` で渡す。`vault` は、Obsidian が窓を選ぶために必要。
 */
export function obsidianGitUri(vault: string, hash: string, path: string): string {
	validateHash(hash);
	const params = new URLSearchParams({ vault, commit: hash, file: path });
	return `obsidian://my-palette-git?${params.toString().replaceAll("+", "%20")}`;
}

export function githubFileUri(remote: string, hash: string, path: string): string | undefined {
	validateHash(hash);
	const match = remote
		.trim()
		.match(
			/^(?:https:\/\/github\.com\/|git@github\.com:|ssh:\/\/git@github\.com\/)([^/]+)\/([^/]+?)(?:\.git)?\/?$/i,
		);
	if (!match) return undefined;
	return `https://github.com/${encodeURIComponent(match[1])}/${encodeURIComponent(match[2])}/blob/${hash}/${path.split("/").map(encodeURIComponent).join("/")}`;
}
