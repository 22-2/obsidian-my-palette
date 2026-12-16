import { describe, expect, it } from "vitest";
import { paletteSortKeys } from "src/core/paletteSorting";
import { canSortPalette, paletteSortOptions } from "src/features/palette/paletteSortAvailability";

const home = { kind: "home" } as const;
const notes = { kind: "mode", modeId: "notes" } as const;
const list = { modeEntries: true, sortsLocally: false };
const table = { modeEntries: false, sortsLocally: true };

describe("paletteSortOptions", () => {
	it("モードの一覧を出す Home では並べ替えません", () => {
		expect(canSortPalette({ route: home, mode: "file" }, list)).toBe(false);
		expect(canSortPalette({ route: home, mode: "file" }, table)).toBe(true);
	});

	it("その他の一覧と、並べ替えに対応しないモードでは並べ替えません", () => {
		expect(canSortPalette({ route: { kind: "other" }, mode: "file" }, table)).toBe(false);
		expect(canSortPalette({ route: notes, mode: "command" }, list)).toBe(false);
	});

	it("一覧ではモードごとの基準を出します", () => {
		expect(paletteSortOptions({ route: notes, mode: "everything" }, list)).toEqual(
			paletteSortKeys("everything"),
		);
	});

	it("表では列にある基準だけを出し、検索の側で並べるモードは並べません", () => {
		expect(paletteSortOptions({ route: notes, mode: "file" }, table)).toEqual([
			"name",
			"path",
			"modified",
			"prior",
		]);
		expect(canSortPalette({ route: notes, mode: "everything" }, table)).toBe(false);
	});
});
