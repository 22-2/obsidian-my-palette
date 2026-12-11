import { describe, expect, it } from "vitest";
import { filterGitCommits, gitCommitMatches } from "src/features/git/gitSearch";
import type { GitCommit } from "src/features/git/gitClient";

const commits: GitCommit[] = [
	{
		hash: "abc123",
		parents: [],
		date: "2026-01-01T12:00:00+09:00",
		author: "Alice",
		subject: "fix menu",
	},
	{
		hash: "def456",
		parents: [],
		date: "2026-01-31T12:00:00+09:00",
		author: "Bob",
		subject: "add fix",
	},
	{
		hash: "fed789",
		parents: [],
		date: "2026-02-01T12:00:00+09:00",
		author: "Alice",
		subject: "add menu",
	},
];
const subjects = (query: string) =>
	filterGitCommits(query, commits).map((commit) => commit.subject);

describe("Git の検索構文", () => {
	it("対象の項目を指定し、空白を AND として組み合わせる", () => {
		expect(subjects("author:Alice message:menu")).toEqual(["fix menu", "add menu"]);
		expect(subjects("commit:abc")).toEqual(["fix menu"]);
		expect(subjects('message:"fix menu"')).toEqual(["fix menu"]);
	});
	it("OR、除外とグループを既存構文と同じように扱う", () => {
		expect(subjects("<author:Bob | message:menu> !message:add")).toEqual(["fix menu"]);
		expect(subjects("!author:Alice")).toEqual(["add fix"]);
	});
	it("ファイル条件も OR と除外で扱う", () => {
		const files = new Map([["note", new Set(["def456"])]]);
		expect(filterGitCommits("file:note | author:Alice", commits, files)).toEqual(commits);
		expect(filterGitCommits("!file:note", commits, files)).toEqual([commits[0], commits[2]]);
	});
	it("変更内容とファイル条件を同じファイルで照合し、OR と除外を扱う", () => {
		const paths = new Map([
			[
				"change\0笑った",
				new Map([
					["abc123", new Set(["a.md"])],
					["def456", new Set(["b.md"])],
				]),
			],
			[
				"file\0a.md",
				new Map([
					["abc123", new Set(["a.md"])],
					["def456", new Set(["a.md"])],
				]),
			],
		]);
		const find = (query: string) =>
			filterGitCommits(query, commits, new Map(), paths).map((item) => item.hash);
		expect(find("change:笑った file:a.md")).toEqual(["abc123"]);
		expect(find("<change:笑った file:a.md> | author:Bob")).toEqual(["abc123", "def456"]);
		expect(find("!<change:笑った file:a.md>")).toEqual(["def456", "fed789"]);
		expect(find("change:笑った !file:a.md")).toEqual([]);
	});
	it("一致した OR の枝の肯定 change と file のファイルを返す", () => {
		const paths = new Map([
			[
				"change\0one",
				new Map([
					["abc123", new Set(["a.md", "b.md"])],
					["def456", new Set(["b.md"])],
				]),
			],
			["change\0two", new Map([["abc123", new Set(["b.md", "c.md"])]])],
			["file\0md", new Map([["abc123", new Set(["a.md", "b.md", "c.md"])]])],
		]);
		const matches = (query: string) =>
			gitCommitMatches(query, commits, paths).map(({ commit, matchedPaths }) => [
				commit.hash,
				matchedPaths,
			]);
		expect(matches("change:one change:two file:md")).toEqual([["abc123", ["b.md"]]]);
		expect(matches("<change:one file:md> | author:Bob")).toEqual([
			["abc123", ["a.md", "b.md"]],
			["def456", undefined],
		]);
		expect(matches("!change:one")).toEqual([["fed789", undefined]]);
		expect(matches("change:one change:two")).toEqual([["abc123", ["a.md", "b.md", "c.md"]]]);
		expect(matches("file:md")).toEqual([["abc123", ["a.md", "b.md", "c.md"]]]);
		expect(matches("file:md | author:Bob")).toEqual([
			["abc123", ["a.md", "b.md", "c.md"]],
			["def456", undefined],
		]);
	});
	it("表示上の作者日付を両端を含めて比較する", () => {
		expect(subjects("after:2026-01-01 before:2026-01-31")).toEqual(["fix menu", "add fix"]);
		expect(subjects("after:2026-02-30")).toEqual([]);
	});
	it("入力途中の空の条件は無視し、未対応の接頭辞は通常の検索語として扱う", () => {
		expect(subjects("author:")).toHaveLength(3);
		expect(subjects("!author:")).toHaveLength(3);
		expect(subjects("unknown:value")).toEqual([]);
	});
	it("従来の対象横断の検索も保持する", () => {
		expect(subjects("Alice menu")).toEqual(["fix menu", "add menu"]);
	});
});
