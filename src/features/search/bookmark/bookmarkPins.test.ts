import type { App } from "obsidian";
import { describe, expect, it, vi } from "vitest";
import { logger } from "src/core/logger";
import { BookmarkPins, bookmarkPinKey } from "src/features/search/bookmark/bookmarkPins";

describe("bookmarkPinKey", () => {
	it("ファイルはパス、検索はクエリ、グループはたどったタイトルで鍵を作る", () => {
		expect(bookmarkPinKey({ type: "file", path: "a/b.md" }, ["b"])).toBe("file:a/b.md");
		expect(bookmarkPinKey({ type: "search", query: "tag:#x" }, ["x"])).toBe("search:tag:#x");
		expect(bookmarkPinKey({ type: "group", title: "Inner" }, ["Work", "Inner"])).toBe(
			"group:Work/Inner",
		);
	});

	it("パスの無いファイルや空の検索のように、見分けられない項目には鍵を作らない", () => {
		expect(bookmarkPinKey({ type: "file" }, [])).toBeUndefined();
		expect(bookmarkPinKey({ type: "search" }, [])).toBeUndefined();
		expect(bookmarkPinKey({ type: "folder" }, [])).toBeUndefined();
	});

	it("同じファイルは、どのグループにあっても同じ鍵になる", () => {
		const entry = { type: "file", path: "a.md" };
		expect(bookmarkPinKey(entry, ["Work", "a"])).toBe(bookmarkPinKey(entry, ["a"]));
	});
});

describe("BookmarkPins", () => {
	async function store() {
		vi.spyOn(logger, "error").mockImplementation(() => undefined);
		const app = { vault: { adapter: {}, getName: () => "test" } } as unknown as App;
		const pins = new BookmarkPins(app);
		await pins.load();
		return pins;
	}

	it("ピン留めを切り替え、解除する", async () => {
		const pins = await store();
		expect(pins.has("file:a.md")).toBe(false);
		pins.toggle(["file:a.md"]);
		expect(pins.has("file:a.md")).toBe(true);
		pins.toggle(["file:a.md"]);
		expect(pins.has("file:a.md")).toBe(false);
		await pins.dispose();
		vi.restoreAllMocks();
	});

	it("まとめて切り替えるとき、すべてピン留め済みなら解除し、混ざっていれば残りをピン留めする", async () => {
		const pins = await store();
		pins.toggle(["file:a.md"]);
		pins.toggle(["file:a.md", "file:b.md"]);
		expect(pins.has("file:a.md")).toBe(true);
		expect(pins.has("file:b.md")).toBe(true);
		pins.toggle(["file:a.md", "file:b.md"]);
		expect(pins.has("file:a.md")).toBe(false);
		expect(pins.has("file:b.md")).toBe(false);
		await pins.dispose();
		vi.restoreAllMocks();
	});

	it("空の指定や重複した鍵では、何も壊さない", async () => {
		const pins = await store();
		pins.toggle([]);
		pins.toggle(["file:a.md", "file:a.md"]);
		expect(pins.has("file:a.md")).toBe(true);
		await pins.dispose();
		vi.restoreAllMocks();
	});
});
