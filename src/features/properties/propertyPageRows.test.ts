import type { TFile } from "obsidian";
import { describe, expect, it, vi } from "vitest";
import { ICONS } from "src/core/icons";
import type { TagChoice } from "src/features/tags/tagChoices";
import { listRows, newKindRows, tagRows } from "src/features/properties/propertyPageRows";

vi.mock("obsidian", async () => await import("src/ui/testing/obsidianDom"));

const files = (count: number) =>
	Array.from({ length: count }, (_, index) => ({ path: `${index}.md` }) as unknown as TFile);

describe("タグのページの行", () => {
	const choices: TagChoice[] = [
		{ tag: "fresh", count: 4, registered: false },
		{ tag: "some", count: 2, registered: false, appliedCount: 1 },
		{ tag: "all", count: 9, registered: true, appliedCount: 2 },
	];

	it("すべてのノートにあるタグは外し、それ以外は付けます", () => {
		const rows = tagRows(choices, files(2), "");
		expect(rows.map((row) => [row.primary, row.icon, row.edit])).toEqual([
			["#fresh", ICONS.unchecked, { type: "add", value: "fresh" }],
			["#some", ICONS.partiallyChecked, { type: "add", value: "some" }],
			["#all", ICONS.checked, { type: "remove", value: "all" }],
		]);
	});

	it("付け外しの前後で、同じタグの行は同じ識別子になります", () => {
		const before = tagRows(choices, files(2), "")[0].id;
		const after = tagRows([{ ...choices[0], registered: true }], files(2), "")[0].id;
		expect(after).toBe(before);
	});

	it("入力したまだないタグを、新しいタグとして先頭に出します", () => {
		const [first] = tagRows(choices, files(1), "#brand-new");
		expect(first).toMatchObject({
			primary: "#brand-new",
			edit: { type: "add", value: "brand-new" },
		});
	});
});

describe("リストのページの行", () => {
	it("すべてにある値、一部にある値、Vault の値の順に並べます", () => {
		const rows = listRows("topic", [["a", "b"], ["a"]], ["c", "a"], "");
		expect(rows.map((row) => [row.primary, row.icon, row.edit?.type])).toEqual([
			["a", ICONS.checked, "remove"],
			["b", ICONS.partiallyChecked, "add"],
			["c", ICONS.unchecked, "add"],
		]);
	});

	it("どの値とも一致しない入力は、新しい値として先頭に出します", () => {
		const rows = listRows("topic", [["alpha"]], [], "beta");
		expect(rows[0]).toMatchObject({ primary: "beta", edit: { type: "add", value: "beta" } });
		expect(listRows("topic", [["alpha"]], [], "alpha")[0].primary).toBe("alpha");
	});
});

describe("新しいキーの種類の行", () => {
	it("1つのノートにはすべての種類を出し、複数のノートにはリストだけを出します", () => {
		expect(newKindRows("due", false, "").map((row) => row.edit)).toHaveLength(6);
		expect(newKindRows("due", true, "").map((row) => row.edit)).toEqual([
			{ type: "start", kind: "list" },
		]);
	});
});
