import type { App } from "obsidian";
import type { PaletteProvider, PaletteSearchRequest } from "src/core/PaletteProvider";
import type { GitCommitResult, GitFileResult } from "src/core/results";
import { searchFuzzyQuery } from "src/core/fuzzyQuery";
import {
	listChanges,
	listCommits,
	listCommitsForPath,
	listChangedPaths,
	type GitChange,
	type GitCommit,
} from "src/features/git/gitClient";
import { repositoryRoot } from "src/features/git/gitRepository";
import { filterGitCommits, gitFilePatterns, gitPatterns } from "src/features/git/gitSearch";

/** 読み込んでからこの時間内の履歴は、入力のたびに読み直さない。 */
const HISTORY_FRESH_MS = 2_000;
/** 変更ファイルを覚えておくコミットの数。 */
const CHANGES_CACHE_SIZE = 20;

export class GitProvider implements PaletteProvider<GitCommitResult | GitFileResult> {
	private history?: { root: string; commits: GitCommit[]; loadedAt: number };
	private reloading = false;
	/** コミットの変更ファイルは後から変わらないので、読み直さない。 */
	private readonly changes = new Map<string, GitChange[]>();
	private readonly fileSearches = new Map<string, ReadonlySet<string>>();
	private readonly pathSearches = new Map<string, ReadonlyMap<string, ReadonlySet<string>>>();
	private readonly listeners = new Set<() => void>();

	constructor(private readonly app: App) {}

	subscribe(listener: () => void): () => void {
		this.listeners.add(listener);
		return () => this.listeners.delete(listener);
	}

	async search({
		query,
		signal,
		gitCommit,
	}: PaletteSearchRequest): Promise<(GitCommitResult | GitFileResult)[]> {
		const root = await repositoryRoot(this.app);
		if (gitCommit) {
			const changes = await this.changesOf(root, gitCommit, signal);
			return searchFuzzyQuery(query, changes, [
				(change) => change.path,
				(change) => change.oldPath ?? "",
			]).map(({ obj: change }) => ({
				id: `git-file:${gitCommit.hash}:${change.path}`,
				mode: "git" as const,
				kind: "file" as const,
				root,
				primary: change.path.split("/").at(-1) ?? change.path,
				secondary: change.oldPath ? `${change.oldPath} → ${change.path}` : change.path,
				icon: "file",
				commit: gitCommit,
				change,
			}));
		}
		const commits = await this.commitsOf(root, signal);
		const patterns = gitFilePatterns(query);
		const files = new Map<string, ReadonlySet<string>>();
		const changes = gitPatterns(query, "change");
		if (changes.length) {
			const conditions = [
				...changes.map((value) => ({ kind: "change" as const, value })),
				...patterns.map((value) => ({ kind: "file" as const, value })),
			];
			if (
				conditions.some(
					({ kind, value }) => !this.pathSearches.has(`${root}\0${kind}\0${value}`),
				)
			)
				await waitForChangeInput(signal);
			const paths = new Map<string, ReadonlyMap<string, ReadonlySet<string>>>();
			for (const { kind, value } of conditions) {
				const key = `${root}\0${kind}\0${value}`;
				let matches = this.pathSearches.get(key);
				if (!matches) {
					matches = await listChangedPaths(
						root,
						kind === "file" ? { file: value } : { change: value },
						signal,
					);
					if (signal?.aborted) throw new DOMException("Aborted", "AbortError");
					if (this.history?.root === root && sameCommits(this.history.commits, commits)) {
						this.pathSearches.set(key, matches);
						const oldest = this.pathSearches.keys().next().value;
						if (this.pathSearches.size > 20 && oldest !== undefined)
							this.pathSearches.delete(oldest);
					}
				}
				paths.set(`${kind}\0${value}`, matches);
			}
			return this.commitResults(filterGitCommits(query, commits, files, paths));
		}
		for (const pattern of patterns) {
			const key = `${root}\0${pattern}`;
			let matches = this.fileSearches.get(key);
			if (!matches) {
				matches = await listCommitsForPath(root, pattern, signal);
				if (signal?.aborted) throw new DOMException("Aborted", "AbortError");
				if (this.history?.root === root && sameCommits(this.history.commits, commits)) {
					this.fileSearches.set(key, matches);
					const oldest = this.fileSearches.keys().next().value;
					if (this.fileSearches.size > 20 && oldest !== undefined)
						this.fileSearches.delete(oldest);
				}
			}
			files.set(pattern, matches);
		}
		return this.commitResults(filterGitCommits(query, commits, files));
	}

	private commitResults(commits: readonly GitCommit[]): GitCommitResult[] {
		return commits.map((commit) => ({
			id: `git:${commit.hash}`,
			mode: "git",
			kind: "commit",
			primary: commit.subject,
			secondary: `${commit.hash.slice(0, 8)} · ${commit.date.slice(0, 10)} · ${commit.author}`,
			icon: "git-commit-horizontal",
			hash: commit.hash,
			parents: commit.parents,
		}));
	}

	/**
	 * Why: Windows では git の起動だけで数十ミリ秒かかり、待つあいだ一覧が空になる。読み込み済みの
	 * 履歴はすぐ返し、古くなっていれば裏で読み直して、変わったときだけ購読者に知らせる。
	 */
	private async commitsOf(root: string, signal?: AbortSignal): Promise<GitCommit[]> {
		const history = this.history;
		if (history?.root !== root) {
			const commits = await listCommits(root, signal);
			this.history = { root, commits, loadedAt: Date.now() };
			return commits;
		}
		if (Date.now() - history.loadedAt >= HISTORY_FRESH_MS) this.reload(root);
		return history.commits;
	}

	private reload(root: string): void {
		if (this.reloading) return;
		this.reloading = true;
		listCommits(root)
			.then(
				(commits) => {
					const previous = this.history?.commits;
					this.history = { root, commits, loadedAt: Date.now() };
					if (!previous || !sameCommits(previous, commits)) {
						this.fileSearches.clear();
						this.pathSearches.clear();
						this.notify();
					}
				},
				() => {
					// 読み直せなければ履歴を捨てる。次の検索が読み込みからやり直し、失敗を表示する。
					this.history = undefined;
					this.notify();
				},
			)
			.finally(() => {
				this.reloading = false;
			});
	}

	private async changesOf(
		root: string,
		commit: Pick<GitCommit, "hash" | "parents">,
		signal?: AbortSignal,
	): Promise<GitChange[]> {
		const key = `${root}\0${commit.hash}\0${commit.parents[0] ?? ""}`;
		const cached = this.changes.get(key);
		if (cached) return cached;
		const changes = await listChanges(root, commit, signal);
		this.changes.set(key, changes);
		const oldest = this.changes.keys().next().value;
		if (this.changes.size > CHANGES_CACHE_SIZE && oldest !== undefined)
			this.changes.delete(oldest);
		return changes;
	}

	private notify(): void {
		for (const listener of this.listeners) listener();
	}
}

/** 重い差分検索は入力が落ち着いてから始め、次の入力では待機も中止する。 */
function waitForChangeInput(signal?: AbortSignal): Promise<void> {
	return new Promise((resolve, reject) => {
		if (signal?.aborted) {
			reject(new DOMException("Aborted", "AbortError"));
			return;
		}
		const timer = window.setTimeout(() => {
			signal?.removeEventListener("abort", cancel);
			resolve();
		}, 400);
		const cancel = () => {
			window.clearTimeout(timer);
			reject(new DOMException("Aborted", "AbortError"));
		};
		signal?.addEventListener("abort", cancel, { once: true });
	});
}

/** コミットは中身が変わらないので、並びが同じなら同じ履歴とみなす。 */
function sameCommits(a: readonly GitCommit[], b: readonly GitCommit[]): boolean {
	return a.length === b.length && a.every((commit, index) => commit.hash === b[index].hash);
}
