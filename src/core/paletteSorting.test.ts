import type { App, TFile } from "obsidian";
import { describe, expect, it } from "vitest";
import {
	isPaletteSortableMode,
	pinnedBookmarksFirst,
	sortPaletteResults,
} from "src/core/paletteSorting";
import type { BookmarkResult, PaletteResult } from "src/core/results";

function fakeApp(recent: string[] = []): App {
	return {
		workspace: { getLastOpenFiles: () => recent },
		metadataCache: { getFileCache: () => null },
	} as unknown as App;
}

function bookmarkFile(path: string, mtime: number): BookmarkResult {
	const file = { path, stat: { mtime, ctime: mtime } } as TFile;
	return {
		id: `bookmark:file:${path}`,
		mode: "bookmark",
		kind: "file",
		primary: path,
		secondary: path,
		icon: "bookmark",
		file,
	};
}

const group: BookmarkResult = {
	id: "bookmark:group:0",
	mode: "bookmark",
	kind: "group",
	primary: "Work",
	secondary: "2 件",
	icon: "folder",
	groupPath: [0],
};

const search: BookmarkResult = {
	id: "bookmark:search:q",
	mode: "bookmark",
	kind: "search",
	primary: "tag:#x",
	secondary: "tag:#x",
	icon: "search",
	query: "tag:#x",
};

const ids = (results: readonly PaletteResult[]) => results.map(({ id }) => id);

describe("ブックマークの並べ替え", () => {
	it("ブックマークのモードを並べ替えの対象にする", () => {
		expect(isPaletteSortableMode("bookmark")).toBe(true);
		expect(isPaletteSortableMode("tab")).toBe(false);
	});

	it("ファイルを指す行だけを並べ替え、グループと検索の行は元の位置に残す", () => {
		const results = [
			group,
			bookmarkFile("c.md", 1),
			search,
			bookmarkFile("a.md", 3),
			bookmarkFile("b.md", 2),
		];
		const sorted = sortPaletteResults(fakeApp(), results, { key: "name", desc: false });
		expect(ids(sorted)).toEqual([
			group.id,
			"bookmark:file:a.md",
			search.id,
			"bookmark:file:b.md",
			"bookmark:file:c.md",
		]);
	});

	it("更新日時で降順に並べ、日時を持たない行は元の順序のまま末尾側に置く", () => {
		const sorted = sortPaletteResults(
			fakeApp(),
			[bookmarkFile("old.md", 1), bookmarkFile("new.md", 9), bookmarkFile("mid.md", 5)],
			{ key: "modified", desc: true },
		);
		expect(ids(sorted)).toEqual([
			"bookmark:file:new.md",
			"bookmark:file:mid.md",
			"bookmark:file:old.md",
		]);
	});

	it("最近開いた順で、開いていないファイルを末尾に置く", () => {
		const sorted = sortPaletteResults(
			fakeApp(["b.md", "a.md"]),
			[bookmarkFile("a.md", 1), bookmarkFile("never.md", 1), bookmarkFile("b.md", 1)],
			{ key: "recent", desc: false },
		);
		expect(ids(sorted)).toEqual([
			"bookmark:file:b.md",
			"bookmark:file:a.md",
			"bookmark:file:never.md",
		]);
	});

	it("並べ替えを指定しなければ、元の順序をそのまま返す", () => {
		const results = [bookmarkFile("b.md", 1), group, bookmarkFile("a.md", 2)];
		expect(sortPaletteResults(fakeApp(), results, undefined)).toEqual(results);
	});
});

describe("ピン留めされたブックマークの先頭への集約", () => {
	const pin = (result: BookmarkResult): BookmarkResult => ({ ...result, pinned: true });

	it("ピン留めされた行を、元の順序を保ったまま先頭に集める", () => {
		const results = [
			bookmarkFile("a.md", 1),
			pin(bookmarkFile("b.md", 2)),
			group,
			pin(search),
			bookmarkFile("c.md", 3),
		];
		expect(ids(pinnedBookmarksFirst(results))).toEqual([
			"bookmark:file:b.md",
			search.id,
			"bookmark:file:a.md",
			group.id,
			"bookmark:file:c.md",
		]);
	});

	it("ピン留めが無ければ、順序を変えない", () => {
		const results = [bookmarkFile("b.md", 1), group, bookmarkFile("a.md", 2)];
		expect(pinnedBookmarksFirst(results)).toEqual(results);
	});

	it("並べ替えたあとにも先頭を保つ", () => {
		const sorted = sortPaletteResults(
			fakeApp(),
			[bookmarkFile("a.md", 1), pin(bookmarkFile("z.md", 2)), bookmarkFile("b.md", 3)],
			{ key: "name", desc: false },
		);
		expect(ids(pinnedBookmarksFirst(sorted))).toEqual([
			"bookmark:file:z.md",
			"bookmark:file:a.md",
			"bookmark:file:b.md",
		]);
	});

	it("ブックマーク以外の行は、ピン留めの印があっても動かさない", () => {
		const note: PaletteResult = {
			id: "file:x.md",
			mode: "file",
			primary: "x",
			secondary: "x.md",
			icon: "file",
			vaultPath: "x.md",
		};
		expect(ids(pinnedBookmarksFirst([note, pin(bookmarkFile("a.md", 1))]))).toEqual([
			"bookmark:file:a.md",
			"file:x.md",
		]);
	});
});
