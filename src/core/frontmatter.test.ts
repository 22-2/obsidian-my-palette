import { describe, expect, it } from "vitest";
import {
	mergeFrontmatterTags,
	normalizeFrontmatterAliases,
	normalizeFrontmatterKeywords,
	normalizeFrontmatterProperties,
	normalizeFrontmatterTags,
	removeFrontmatterTags,
} from "src/core/frontmatter";

describe("正規化Frontmatterエイリアス", () => {
	it("リストでも文字列1つでも受け取り、空の別名は捨てます", () => {
		expect(normalizeFrontmatterAliases(["Alpha", " ", "あるふぁ", 3])).toEqual([
			"Alpha",
			"あるふぁ",
			"3",
		]);
		expect(normalizeFrontmatterAliases("Alpha")).toEqual(["Alpha"]);
		expect(normalizeFrontmatterAliases(7)).toEqual(["7"]);
	});

	it("空や未設定の値、文字列でも数でもない値は空にします", () => {
		expect(normalizeFrontmatterAliases(undefined)).toEqual([]);
		expect(normalizeFrontmatterAliases("  ")).toEqual([]);
		expect(normalizeFrontmatterAliases({ name: "x" })).toEqual([]);
	});
});

describe("正規化Frontmatterキーワード", () => {
	it("文字列配列のみを受け入れ、空または無効な要素をスキップします", () => {
		expect(
			normalizeFrontmatterKeywords([" 日本語 ", "two words", "", " ", 42, null, "日本語"]),
		).toEqual(["日本語", "two words"]);
		expect(normalizeFrontmatterKeywords(undefined)).toEqual([]);
		expect(normalizeFrontmatterKeywords("keyword")).toEqual([]);
	});
});

describe("フロントマタータグを削除", () => {
	it("大文字と小文字やハッシュに関係なく、順序を維持しながらタグを削除します", () => {
		expect(removeFrontmatterTags(["z", "#Project", "a"], ["project"])).toEqual(["z", "a"]);
		expect(removeFrontmatterTags("only", ["#only"])).toEqual([]);
	});
});

describe("正規化Frontmatterタグ", () => {
	it("リストと文字列形式を読み取ります", () => {
		expect(normalizeFrontmatterTags(["a", 1])).toEqual(["a", "1"]);
		expect(normalizeFrontmatterTags("a, b c")).toEqual(["a", "b", "c"]);
		expect(normalizeFrontmatterTags(undefined)).toEqual([]);
		expect(normalizeFrontmatterTags({ tag: "a" })).toEqual([]);
	});
});

describe("Frontmatterタグをマージする", () => {
	it("タグを追加し、大文字と小文字のみが重複する場合は既存のスペルを保持し、並べ替えます。", () => {
		expect(mergeFrontmatterTags("Project, b", ["project", "a", "#b"])).toEqual([
			"Project",
			"a",
			"b",
		]);
	});
});

describe("フロントマターのプロパティの正規化", () => {
	it("値を検索できる文字列の一覧にし、値のないキーも残します", () => {
		expect(
			normalizeFrontmatterProperties({
				status: "done",
				count: 3,
				published: false,
				tags: ["a", 1, null, ""],
				empty: null,
				nested: { a: 1 },
				link: "[[Note]]",
			}),
		).toEqual({
			status: ["done"],
			count: ["3"],
			published: ["false"],
			tags: ["a", "1"],
			empty: [],
			nested: [],
			link: ["[[Note]]"],
		});
		expect(normalizeFrontmatterProperties(undefined)).toEqual({});
	});
});
