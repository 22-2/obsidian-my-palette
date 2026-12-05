import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { App } from "obsidian";
import type { GitCommitResult } from "src/core/results";
import { GitProvider } from "src/features/git/GitProvider";
import {
	listChanges,
	listCommits,
	listCommitsForPath,
	type GitCommit,
} from "src/features/git/gitClient";
import { repositoryRoot } from "src/features/git/gitRepository";

vi.mock("src/features/git/gitRepository", () => ({ repositoryRoot: vi.fn() }));
vi.mock("src/features/git/gitClient", () => ({
	listCommits: vi.fn(),
	listChanges: vi.fn(),
	listCommitsForPath: vi.fn(),
}));

beforeEach(() => {
	vi.mocked(repositoryRoot).mockResolvedValue("root");
});

afterEach(() => {
	vi.useRealTimers();
	vi.resetAllMocks();
});

function commit(hash: string, subject: string): GitCommit {
	return { hash: hash.repeat(40), parents: [], date: "2026-11-20", author: "Test", subject };
}

describe("GitProvider", () => {
	it("中断されたファイル検索はキャッシュしない", async () => {
		vi.mocked(listCommits).mockResolvedValue([commit("a", "first")]);
		let finish!: (value: Set<string>) => void;
		vi.mocked(listCommitsForPath)
			.mockReturnValueOnce(
				new Promise((resolve) => {
					finish = resolve;
				}),
			)
			.mockResolvedValueOnce(new Set(["a".repeat(40)]));
		const provider = new GitProvider({} as App);
		const controller = new AbortController();
		const pending = provider.search({
			mode: "git",
			query: "file:note",
			signal: controller.signal,
		});
		await vi.waitFor(() => expect(listCommitsForPath).toHaveBeenCalledOnce());
		controller.abort();
		finish(new Set());
		await expect(pending).rejects.toMatchObject({ name: "AbortError" });
		expect(
			(await provider.search({ mode: "git", query: "file:note" })).map(
				(item) => item.primary,
			),
		).toEqual(["first"]);
		expect(listCommitsForPath).toHaveBeenCalledTimes(2);
	});
	it("file 条件の結果を再利用し、ほかの条件と組み合わせる", async () => {
		vi.mocked(listCommits).mockResolvedValue([commit("a", "first"), commit("b", "second")]);
		vi.mocked(listCommitsForPath).mockResolvedValue(new Set(["b".repeat(40)]));
		const provider = new GitProvider({} as App);
		expect(
			(await provider.search({ mode: "git", query: "file:note message:second" })).map(
				(item) => item.primary,
			),
		).toEqual(["second"]);
		expect(
			(await provider.search({ mode: "git", query: "!file:note" })).map(
				(item) => item.primary,
			),
		).toEqual(["first"]);
		expect(listCommitsForPath).toHaveBeenCalledTimes(1);
	});
	it("reuses recent history while typing without reloading it", async () => {
		vi.mocked(listCommits).mockResolvedValueOnce([commit("a", "first")]);
		const provider = new GitProvider({} as App);
		expect((await provider.search({ mode: "git", query: "" }))[0].primary).toBe("first");
		expect((await provider.search({ mode: "git", query: "first" }))[0].primary).toBe("first");
		expect(listCommits).toHaveBeenCalledTimes(1);
	});

	it("answers from stale history and notifies once the reloaded history differs", async () => {
		vi.useFakeTimers();
		vi.mocked(listCommits)
			.mockResolvedValueOnce([commit("a", "first")])
			.mockResolvedValueOnce([commit("b", "second"), commit("a", "first")]);
		const provider = new GitProvider({} as App);
		const listener = vi.fn();
		provider.subscribe(listener);
		await provider.search({ mode: "git", query: "" });
		vi.advanceTimersByTime(2_000);

		const stale = await provider.search({ mode: "git", query: "" });
		expect(stale.map((result) => result.primary)).toEqual(["first"]);
		await vi.waitFor(() => expect(listener).toHaveBeenCalledTimes(1));
		const fresh = await provider.search({ mode: "git", query: "" });
		expect(fresh.map((result) => result.primary)).toEqual(["second", "first"]);
		expect(listCommits).toHaveBeenCalledTimes(2);
	});

	it("does not notify when the reloaded history is unchanged", async () => {
		vi.useFakeTimers();
		vi.mocked(listCommits).mockResolvedValue([commit("a", "first")]);
		const provider = new GitProvider({} as App);
		const listener = vi.fn();
		provider.subscribe(listener);
		await provider.search({ mode: "git", query: "" });
		vi.advanceTimersByTime(2_000);
		await provider.search({ mode: "git", query: "" });
		await vi.waitFor(() => expect(listCommits).toHaveBeenCalledTimes(2));
		await Promise.resolve();
		expect(listener).not.toHaveBeenCalled();
	});

	it("drops the history when reloading fails so the next search reports the error", async () => {
		vi.useFakeTimers();
		vi.mocked(listCommits)
			.mockResolvedValueOnce([commit("a", "first")])
			.mockRejectedValueOnce(new Error("broken"))
			.mockRejectedValueOnce(new Error("broken"));
		const provider = new GitProvider({} as App);
		const listener = vi.fn();
		provider.subscribe(listener);
		await provider.search({ mode: "git", query: "" });
		vi.advanceTimersByTime(2_000);
		await provider.search({ mode: "git", query: "" });
		await vi.waitFor(() => expect(listener).toHaveBeenCalledTimes(1));
		await expect(provider.search({ mode: "git", query: "" })).rejects.toThrow("broken");
	});

	it("reads the changed files of a commit only once", async () => {
		vi.mocked(listChanges).mockResolvedValue([{ status: "M", path: "note.md" }]);
		const provider = new GitProvider({} as App);
		const gitCommit: GitCommitResult = {
			id: "git:a",
			mode: "git",
			kind: "commit",
			primary: "first",
			secondary: "",
			icon: "git-commit-horizontal",
			hash: "a".repeat(40),
			parents: [],
		};
		await provider.search({ mode: "git", query: "", gitCommit });
		const results = await provider.search({ mode: "git", query: "note", gitCommit });
		expect(results.map((result) => result.primary)).toEqual(["note.md"]);
		expect(listChanges).toHaveBeenCalledTimes(1);
	});
});
