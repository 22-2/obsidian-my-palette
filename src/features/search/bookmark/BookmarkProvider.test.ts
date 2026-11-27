import { describe, expect, it, vi } from "vitest";
import type { App } from "obsidian";
import { TFile } from "obsidian";
import type { BookmarkEntry } from "src/core/bookmarkEntry";
import type { BookmarkView } from "src/core/bookmarkView";
import { BookmarkProvider } from "src/features/search/bookmark/BookmarkProvider";

vi.mock("obsidian", () => ({ TFile: class TFile {} }));

function vaultFile(path: string): TFile {
	return Object.assign(new TFile(), { path });
}

function fixture(
	items: BookmarkEntry[],
	view: BookmarkView,
	existingPaths: string[],
	frontmatterByPath: Record<string, Record<string, unknown>> = {},
) {
	const files = new Map(existingPaths.map((path) => [path, vaultFile(path)]));
	const app = {
		internalPlugins: { getEnabledPluginById: () => ({ items }) },
		vault: { getAbstractFileByPath: (path: string) => files.get(path) ?? null },
		metadataCache: {
			getFileCache: (file: TFile) => ({ frontmatter: frontmatterByPath[file.path] }),
		},
	} as unknown as App;
	return new BookmarkProvider(app, undefined, () => view);
}

function tree() {
	const a: BookmarkEntry = { type: "file", path: "notes/a.md" };
	const b: BookmarkEntry = { type: "file", path: "b.md", title: "Bee" };
	const gone: BookmarkEntry = { type: "file", path: "gone.md" };
	const search: BookmarkEntry = { type: "search", query: "tag:#x" };
	const inner: BookmarkEntry = { type: "group", title: "Inner", items: [b] };
	const work: BookmarkEntry = { type: "group", title: "Work", items: [inner, search, gone] };
	return { a, b, work, inner, items: [a, work] };
}

const EXISTING = ["notes/a.md", "b.md"];

describe("BookmarkProvider のフラットビュー", () => {
	it("グループを行にせず、グループの辿りを付けてすべてを並べる", async () => {
		const t = tree();
		const results = await fixture(t.items, "flat", EXISTING).search({
			mode: "bookmark",
			query: "",
		});
		expect(results.map(({ kind, primary }) => [kind, primary])).toEqual([
			["file", "notes/a.md"],
			["file", "Work › Inner › Bee"],
			["search", "Work › tag:#x"],
		]);
	});

	it("フラットビューでは、グループのパスが渡されても無視する", async () => {
		const t = tree();
		const results = await fixture(t.items, "flat", EXISTING).search({
			mode: "bookmark",
			query: "",
			bookmarkGroup: [1],
		});
		expect(results).toHaveLength(3);
	});
});

describe("BookmarkProvider のツリービュー", () => {
	it("最上位では、直下の項目だけをグループも含めて並べる", async () => {
		const t = tree();
		const results = await fixture(t.items, "tree", EXISTING).search({
			mode: "bookmark",
			query: "",
		});
		expect(results.map(({ kind, primary }) => [kind, primary])).toEqual([
			["file", "notes/a.md"],
			["group", "Work"],
		]);
		expect(results[1]).toMatchObject({
			groupPath: [1],
			entry: t.work,
			secondary: "3 件",
		});
	});

	it("入ったグループの直下を、辿りなしで並べる", async () => {
		const t = tree();
		const results = await fixture(t.items, "tree", EXISTING).search({
			mode: "bookmark",
			query: "",
			bookmarkGroup: [1],
		});
		expect(results.map(({ kind, primary }) => [kind, primary])).toEqual([
			["group", "Inner"],
			["search", "tag:#x"],
		]);
		expect(results[0].groupPath).toEqual([1, 0]);
	});

	it("入力があれば、入ったグループ以下をグループも含めて探す", async () => {
		const t = tree();
		const provider = fixture(t.items, "tree", EXISTING);
		const results = await provider.search({
			mode: "bookmark",
			query: "bee",
			bookmarkGroup: [1],
		});
		expect(results.map(({ kind, primary }) => [kind, primary])).toEqual([
			["file", "Inner › Bee"],
		]);
		const groups = await provider.search({ mode: "bookmark", query: "inner" });
		expect(groups.map(({ kind, primary }) => [kind, primary])).toContainEqual([
			"group",
			"Work › Inner",
		]);
	});

	it("開けないファイルは、フラットビューと同じく隠す", async () => {
		const t = tree();
		const results = await fixture(t.items, "tree", ["notes/a.md"]).search({
			mode: "bookmark",
			query: "",
			bookmarkGroup: [1, 0],
		});
		expect(results).toEqual([]);
	});

	it("指すグループが無くなっていれば、戻れるよう案内する", async () => {
		const t = tree();
		await expect(
			fixture(t.items, "tree", EXISTING).search({
				mode: "bookmark",
				query: "",
				bookmarkGroup: [5],
			}),
		).rejects.toThrow("このグループは見つかりません");
	});
});

describe("BookmarkProvider のエイリアス", () => {
	const frontmatter = {
		"notes/a.md": { aliases: ["あるふぁ", "Alpha"] },
		"b.md": { alias: "ビー" },
	};

	it("ファイルの別名を、名前の横に並べる", async () => {
		const t = tree();
		const results = await fixture(t.items, "flat", EXISTING, frontmatter).search({
			mode: "bookmark",
			query: "",
		});
		expect(results.map(({ primary }) => primary)).toEqual([
			"notes/a.md / あるふぁ / Alpha",
			"Work › Inner › Bee / ビー",
			"Work › tag:#x",
		]);
	});

	it("別名でもブックマークを見つけられる", async () => {
		const t = tree();
		const provider = fixture(t.items, "flat", EXISTING, frontmatter);
		const results = await provider.search({ mode: "bookmark", query: "あるふぁ" });
		expect(results.map(({ primary }) => primary)).toEqual(["notes/a.md / あるふぁ / Alpha"]);
	});

	it("ツリービューの検索でも、別名で見つけられる", async () => {
		const t = tree();
		const provider = fixture(t.items, "tree", EXISTING, frontmatter);
		const results = await provider.search({ mode: "bookmark", query: "ビー" });
		expect(results.map(({ primary }) => primary)).toEqual(["Work › Inner › Bee / ビー"]);
	});

	it("別名の無いファイルは、名前だけを出す", async () => {
		const t = tree();
		const results = await fixture(t.items, "tree", EXISTING).search({
			mode: "bookmark",
			query: "",
		});
		expect(results[0].primary).toBe("notes/a.md");
	});
});

describe("BookmarkProvider のピン留め", () => {
	function pinnedProvider(view: BookmarkView, keys: string[]) {
		const t = tree();
		const files = new Map(EXISTING.map((path) => [path, vaultFile(path)]));
		const app = {
			internalPlugins: { getEnabledPluginById: () => ({ items: t.items }) },
			vault: { getAbstractFileByPath: (path: string) => files.get(path) ?? null },
			metadataCache: { getFileCache: () => ({}) },
		} as unknown as App;
		return new BookmarkProvider(app, undefined, () => view, {
			has: (key) => keys.includes(key),
		});
	}

	it("ファイルと検索には、パスとクエリの鍵でピン留めの印を付ける", async () => {
		const provider = pinnedProvider("flat", ["file:b.md", "search:tag:#x"]);
		const results = await provider.search({ mode: "bookmark", query: "" });
		expect(results.map(({ pinKey, pinned }) => [pinKey, pinned])).toEqual([
			["file:notes/a.md", false],
			["file:b.md", true],
			["search:tag:#x", true],
		]);
	});

	it("グループには、最上位からのタイトルをたどった鍵を付ける", async () => {
		const provider = pinnedProvider("tree", ["group:Work/Inner"]);
		const inWork = await provider.search({ mode: "bookmark", query: "", bookmarkGroup: [1] });
		expect(inWork[0]).toMatchObject({
			kind: "group",
			pinKey: "group:Work/Inner",
			pinned: true,
		});
		// 検索で入れ子の中から見つかったグループも、同じ鍵になる。
		const found = await provider.search({ mode: "bookmark", query: "inner" });
		expect(found.find(({ kind }) => kind === "group")).toMatchObject({
			pinKey: "group:Work/Inner",
			pinned: true,
		});
	});

	it("ピン留めの情報が無ければ、どれもピン留めされていない", async () => {
		const results = await fixture(tree().items, "flat", EXISTING).search({
			mode: "bookmark",
			query: "",
		});
		expect(results.every(({ pinned }) => pinned === false)).toBe(true);
	});
});
