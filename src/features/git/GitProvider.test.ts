import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { App } from "obsidian";
import type { GitCommitResult } from "src/core/results";
import { GitProvider } from "src/features/git/GitProvider";
import {
	listChanges,
	listCommits,
	listChangedPaths,
	type GitCommit,
} from "src/features/git/gitClient";
import { repositoryRoot } from "src/features/git/gitRepository";

vi.mock("src/features/git/gitRepository", () => ({ repositoryRoot: vi.fn() }));
vi.mock("src/features/git/gitClient", () => ({
	listCommits: vi.fn(),
	listChanges: vi.fn(),
	listChangedPaths: vi.fn(),
}));

beforeEach(() => {
	vi.mocked(repositoryRoot).mockResolvedValue("root");
});

afterEach(() => {
	vi.useRealTimers();
	vi.resetAllMocks();
	vi.unstubAllGlobals();
});

function commit(hash: string, subject: string): GitCommit {
	return { hash: hash.repeat(40), parents: [], date: "2026-11-20", author: "Test", subject };
}

describe("GitProvider", () => {
	it("変更内容の検索は入力が落ち着くまで待ち、中断した検索を起動しない", async () => {
		vi.stubGlobal("window", globalThis);
		vi.mocked(listCommits).mockResolvedValue([commit("a", "first")]);
		const provider = new GitProvider({} as App);
		const controller = new AbortController();
		const pending = provider.search({
			mode: "git",
			query: "change:hello",
			signal: controller.signal,
		});
		await Promise.resolve();
		await Promise.resolve();
		controller.abort();
		await expect(pending).rejects.toMatchObject({ name: "AbortError" });
		expect(listChangedPaths).not.toHaveBeenCalled();
	});

	it("変更内容の検索結果を再利用する", async () => {
		vi.stubGlobal("window", globalThis);
		vi.mocked(listCommits).mockResolvedValue([commit("a", "first")]);
		vi.mocked(listChangedPaths).mockResolvedValue(
			new Map([["a".repeat(40), new Set(["a.md"])]]),
		);
		const provider = new GitProvider({} as App);
		expect(
			(await provider.search({ mode: "git", query: "change:hello" })).map(
				(item) => item.primary,
			),
		).toEqual(["first"]);
		expect(
			(await provider.search({ mode: "git", query: "change:hello" })).map(
				(item) => item.primary,
			),
		).toEqual(["first"]);
		expect(listChangedPaths).toHaveBeenCalledTimes(1);
	});

	it("履歴の再読み込みが同じ結果なら、検索結果をキャッシュできる", async () => {
		vi.useFakeTimers();
		vi.stubGlobal("window", globalThis);
		vi.mocked(listCommits).mockImplementation(async () => [commit("a", "first")]);
		vi.mocked(listChangedPaths).mockResolvedValue(
			new Map([["a".repeat(40), new Set(["a.md"])]]),
		);
		const provider = new GitProvider({} as App);
		await provider.search({ mode: "git", query: "" });
		vi.advanceTimersByTime(2_001);
		const pending = provider.search({ mode: "git", query: "change:hello" });
		await vi.advanceTimersByTimeAsync(500);
		await pending;
		await provider.search({ mode: "git", query: "change:hello" });
		expect(listChangedPaths).toHaveBeenCalledOnce();
	});

	it("Gitの差分検索中に入力を変えると処理を中止し、結果をキャッシュしない", async () => {
		vi.stubGlobal("window", globalThis);
		vi.mocked(listCommits).mockResolvedValue([commit("a", "first")]);
		let cancel!: () => void;
		vi.mocked(listChangedPaths)
			.mockReturnValueOnce(
				new Promise((_, reject) => {
					cancel = () => reject(new DOMException("Aborted", "AbortError"));
				}),
			)
			.mockResolvedValueOnce(new Map([["a".repeat(40), new Set(["a.md"])]]));
		const provider = new GitProvider({} as App);
		const controller = new AbortController();
		const pending = provider.search({
			mode: "git",
			query: "change:hello",
			signal: controller.signal,
		});
		await vi.waitFor(() => expect(listChangedPaths).toHaveBeenCalledOnce());
		expect(vi.mocked(listChangedPaths).mock.calls[0][2]).toBe(controller.signal);
		controller.abort();
		cancel();
		await expect(pending).rejects.toMatchObject({ name: "AbortError" });
		expect(
			(await provider.search({ mode: "git", query: "change:hello" })).map(
				(item) => item.primary,
			),
		).toEqual(["first"]);
		expect(listChangedPaths).toHaveBeenCalledTimes(2);
	});
	it("中断されたファイル検索はキャッシュしない", async () => {
		vi.mocked(listCommits).mockResolvedValue([commit("a", "first")]);
		let finish!: (value: Map<string, Set<string>>) => void;
		vi.mocked(listChangedPaths)
			.mockReturnValueOnce(
				new Promise((resolve) => {
					finish = resolve;
				}),
			)
			.mockResolvedValueOnce(new Map([["a".repeat(40), new Set(["note.md"])]]));
		const provider = new GitProvider({} as App);
		const controller = new AbortController();
		const pending = provider.search({
			mode: "git",
			query: "file:note",
			signal: controller.signal,
		});
		await vi.waitFor(() => expect(listChangedPaths).toHaveBeenCalledOnce());
		controller.abort();
		finish(new Map());
		await expect(pending).rejects.toMatchObject({ name: "AbortError" });
		expect(
			(await provider.search({ mode: "git", query: "file:note" })).map(
				(item) => item.primary,
			),
		).toEqual(["first"]);
		expect(listChangedPaths).toHaveBeenCalledTimes(2);
	});
	it("file 条件の結果を再利用し、ほかの条件と組み合わせる", async () => {
		vi.mocked(listCommits).mockResolvedValue([commit("a", "first"), commit("b", "second")]);
		vi.mocked(listChangedPaths).mockResolvedValue(
			new Map([["b".repeat(40), new Set(["docs/note.md"])]]),
		);
		const provider = new GitProvider({} as App);
		const results = await provider.search({ mode: "git", query: "file:note message:second" });
		expect(results.map((item) => item.primary)).toEqual(["second"]);
		expect((results[0] as GitCommitResult).matchedPaths).toEqual(["docs/note.md"]);
		const negative = await provider.search({ mode: "git", query: "!file:note" });
		expect(negative.map((item) => item.primary)).toEqual(["first"]);
		expect((negative[0] as GitCommitResult).matchedPaths).toBeUndefined();
		expect(listChangedPaths).toHaveBeenCalledTimes(1);
		expect(listChangedPaths).toHaveBeenCalledWith("root", { file: "note" }, undefined);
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

	it("一致ファイルを各親から表示し、全ファイルへの切り替えは第一親を使う", async () => {
		vi.mocked(listChanges).mockImplementation(async (_root, commit) =>
			commit.parents[0] === "first"
				? [
						{ status: "M", path: "other.md" },
						{ status: "M", path: "first.md" },
					]
				: [{ status: "D", path: "second.md" }],
		);
		const provider = new GitProvider({} as App);
		const gitCommit: GitCommitResult = {
			id: "git:a",
			mode: "git",
			kind: "commit",
			primary: "merge",
			secondary: "",
			icon: "git-commit-horizontal",
			hash: "a".repeat(40),
			parents: ["first", "second"],
			matchedPaths: ["first.md", "second.md"],
		};
		const matched = await provider.search({ mode: "git", query: "", gitCommit });
		expect(matched.map((result) => result.primary)).toEqual(["first.md", "second.md"]);
		expect(matched[1]).toMatchObject({ commit: { parents: ["second", "first"] } });
		const all = await provider.search({ mode: "git", query: "", gitCommit, gitShowAll: true });
		expect(all.map((result) => result.primary)).toEqual(["other.md", "first.md"]);
		expect(listChanges).toHaveBeenCalledTimes(2);
	});
});
