import { describe, expect, it, vi } from "vitest";
import type { PaletteResult } from "src/core/results";
import { resultReveal } from "src/features/palette/resultReveal";

vi.mock("obsidian", () => ({ MarkdownView: class {} }));

const file = {
	id: "a.md",
	mode: "file",
	primary: "a",
	secondary: "a.md",
	icon: "file-text",
	vaultPath: "a.md",
} as PaletteResult;
const everything = {
	id: "C:/a.md",
	mode: "everything",
	kind: "file",
	primary: "a",
	secondary: "C:/a.md",
	icon: "file-text",
	absolutePath: "C:/a.md",
} as PaletteResult;

describe("開いたノートで見せるもの", () => {
	it("Everything の結果では、単独の content: の語を返します", () => {
		expect(resultReveal(everything, { mode: "everything", query: "content:約束" })).toEqual({
			kind: "text",
			term: "約束",
		});
	});

	it("結果と違うモードの検索語は使いません", () => {
		expect(resultReveal(file, { mode: "everything", query: "content:約束" })).toBeUndefined();
		expect(resultReveal(everything, { mode: "file", query: "content:約束" })).toBeUndefined();
		expect(resultReveal(file, undefined)).toBeUndefined();
	});
});
