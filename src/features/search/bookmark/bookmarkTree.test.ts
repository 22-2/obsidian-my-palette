import { describe, expect, it } from "vitest";
import type { BookmarkEntry } from "src/core/bookmarkEntry";
import {
	bookmarkChildren,
	bookmarkDescendants,
	bookmarkFilePaths,
	bookmarkGroupAt,
	bookmarkGroupPathByTitles,
	bookmarkGroupTitles,
	bookmarkListAt,
} from "src/features/search/bookmark/bookmarkTree";

function tree() {
	const a: BookmarkEntry = { type: "file", path: "notes/a.md" };
	const b: BookmarkEntry = { type: "file", path: "b.md", title: "Bee" };
	const search: BookmarkEntry = { type: "search", query: "tag:#x" };
	const inner: BookmarkEntry = { type: "group", title: "Inner", items: [b] };
	const work: BookmarkEntry = { type: "group", title: "Work", items: [inner, search] };
	const empty: BookmarkEntry = { type: "group", title: "Empty" };
	return { a, b, search, inner, work, empty, items: [a, work, empty] };
}

describe("bookmarkListAt", () => {
	it("空のパスは最上位の一覧を返す", () => {
		const t = tree();
		expect(bookmarkListAt(t.items, [])).toBe(t.items);
	});

	it("パスに沿ってグループの項目を返す", () => {
		const t = tree();
		expect(bookmarkListAt(t.items, [1])).toBe(t.work.items);
		expect(bookmarkListAt(t.items, [1, 0])).toBe(t.inner.items);
	});

	it("項目を持たないグループは空の一覧になる", () => {
		expect(bookmarkListAt(tree().items, [2])).toEqual([]);
	});

	it("範囲外の位置や、グループでない項目を指すパスは undefined", () => {
		const t = tree();
		expect(bookmarkListAt(t.items, [9])).toBeUndefined();
		expect(bookmarkListAt(t.items, [0])).toBeUndefined();
		expect(bookmarkListAt(t.items, [1, 1])).toBeUndefined();
	});
});

describe("bookmarkGroupAt", () => {
	it("パスが指すグループそのものを返す", () => {
		const t = tree();
		expect(bookmarkGroupAt(t.items, [1])).toBe(t.work);
		expect(bookmarkGroupAt(t.items, [1, 0])).toBe(t.inner);
	});

	it("最上位のパスや辿れないパスは undefined", () => {
		const t = tree();
		expect(bookmarkGroupAt(t.items, [])).toBeUndefined();
		expect(bookmarkGroupAt(t.items, [0])).toBeUndefined();
		expect(bookmarkGroupAt(t.items, [9])).toBeUndefined();
	});
});

describe("bookmarkGroupPathByTitles", () => {
	it("タイトルをたどって、入れ子のグループへのパスを求める", () => {
		const t = tree();
		expect(bookmarkGroupPathByTitles(t.items, ["Work", "Inner"])).toEqual({
			path: [1, 0],
			titles: ["Work", "Inner"],
		});
		expect(bookmarkGroupPathByTitles(t.items, [])).toEqual({ path: [], titles: [] });
	});

	it("途中で見つからなければ、見つかった範囲で止める", () => {
		const t = tree();
		expect(bookmarkGroupPathByTitles(t.items, ["Work", "Gone", "Inner"])).toEqual({
			path: [1],
			titles: ["Work"],
		});
		expect(bookmarkGroupPathByTitles(t.items, ["Gone"])).toEqual({ path: [], titles: [] });
	});

	it("同じタイトルが並ぶときは、最初のグループを選び、ファイルは無視する", () => {
		const first: BookmarkEntry = { type: "group", title: "Same", items: [] };
		const second: BookmarkEntry = { type: "group", title: "Same", items: [] };
		const file: BookmarkEntry = { type: "file", path: "Same.md", title: "Same" };
		expect(bookmarkGroupPathByTitles([file, first, second], ["Same"]).path).toEqual([1]);
	});
});

describe("bookmarkFilePaths", () => {
	it("入れ子のグループの中も含め、ファイルのパスを木の順に重複なく並べる", () => {
		const t = tree();
		const again: BookmarkEntry = { type: "file", path: "b.md" };
		t.inner.items?.push(again);
		expect(bookmarkFilePaths(t.items)).toEqual(["notes/a.md", "b.md"]);
		expect(bookmarkFilePaths(t.empty.items ?? [])).toEqual([]);
	});
});

describe("bookmarkGroupTitles", () => {
	it("辿ったグループのタイトルを返す", () => {
		const t = tree();
		expect(bookmarkGroupTitles(t.items, [])).toEqual([]);
		expect(bookmarkGroupTitles(t.items, [1, 0])).toEqual(["Work", "Inner"]);
	});

	it("辿れないパスは undefined", () => {
		expect(bookmarkGroupTitles(tree().items, [0])).toBeUndefined();
	});
});

describe("bookmarkChildren", () => {
	it("直下の項目を、起点からのパスを付けて返す", () => {
		const t = tree();
		const nodes = bookmarkChildren(t.work.items ?? [], [1]);
		expect(nodes).toEqual([
			{ entry: t.inner, path: [1, 0], trail: [] },
			{ entry: t.search, path: [1, 1], trail: [] },
		]);
	});
});

describe("bookmarkDescendants", () => {
	it("グループも含めて木の順に並べ、途中のグループのタイトルを辿りとして付ける", () => {
		const t = tree();
		expect(bookmarkDescendants(t.items, [])).toEqual([
			{ entry: t.a, path: [0], trail: [] },
			{ entry: t.work, path: [1], trail: [] },
			{ entry: t.inner, path: [1, 0], trail: ["Work"] },
			{ entry: t.b, path: [1, 0, 0], trail: ["Work", "Inner"] },
			{ entry: t.search, path: [1, 1], trail: ["Work"] },
			{ entry: t.empty, path: [2], trail: [] },
		]);
	});

	it("起点がグループなら、辿りはそのグループの中から数える", () => {
		const t = tree();
		const nodes = bookmarkDescendants(t.work.items ?? [], [1]);
		expect(nodes.map(({ entry, path, trail }) => [entry, path, trail])).toEqual([
			[t.inner, [1, 0], []],
			[t.b, [1, 0, 0], ["Inner"]],
			[t.search, [1, 1], []],
		]);
	});
});
