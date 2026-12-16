import { describe, expect, it, vi } from "vitest";
import type { PaletteResult } from "src/core/results";
import {
	frontmatterPropertyLines,
	resultReveal,
	revealState,
} from "src/features/palette/resultReveal";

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
	it("ノートの結果では、除外していないプロパティの条件のキーを返します", () => {
		expect(
			resultReveal(file, {
				mode: "file",
				query: "plan [Status:done]|[status:wip] [due] ![draft]",
			}),
		).toEqual({ kind: "properties", keys: ["status", "due"] });
		expect(resultReveal(file, { mode: "file", query: "plan" })).toBeUndefined();
	});

	it("Everything の結果では、単独の content: の語を返します", () => {
		expect(resultReveal(everything, { mode: "everything", query: "content:約束" })).toEqual({
			kind: "text",
			term: "約束",
		});
	});

	it("結果と違うモードの検索語は使いません", () => {
		expect(resultReveal(file, { mode: "everything", query: "[status]" })).toBeUndefined();
		expect(resultReveal(everything, { mode: "file", query: "content:約束" })).toBeUndefined();
		expect(resultReveal(file, undefined)).toBeUndefined();
	});
});

describe("フロントマターのプロパティの行", () => {
	const text = [
		"---",
		"Status: done",
		"tags:",
		"  - a",
		"  - b",
		'"due date": 2026-12-31',
		"title: x",
		"---",
		"status: not frontmatter",
	].join("\n");

	it("キーの行と、続くリストの行を範囲にします", () => {
		expect(frontmatterPropertyLines(text, ["status", "tags"])).toEqual([
			{ from: 1, to: 1 },
			{ from: 2, to: 4 },
		]);
	});

	it("引用されたキーも読み、フロントマターの外は見ません", () => {
		expect(frontmatterPropertyLines(text, ["due date"])).toEqual([{ from: 5, to: 5 }]);
		expect(frontmatterPropertyLines("status: done", ["status"])).toEqual([]);
		expect(frontmatterPropertyLines("---\nstatus: done", ["status"])).toEqual([]);
	});
});

describe("本体に渡す一時的な状態", () => {
	it("CRLF の改行でも、行の範囲を改行文字の手前までにします", () => {
		const content = "---\r\nstatus: done\r\n---\r\n";
		expect(revealState({ kind: "properties", keys: ["status"] }, content, true)).toEqual({
			match: { content, matches: [[5, 17]] },
		});
	});

	it("一致がなければ何も渡しません", () => {
		expect(revealState({ kind: "text", term: "約束" }, "body", false)).toBeUndefined();
		expect(revealState({ kind: "properties", keys: ["status"] }, "body", true)).toBeUndefined();
	});
});
