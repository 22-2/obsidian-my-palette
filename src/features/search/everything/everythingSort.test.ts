import { describe, expect, it } from "vitest";
import {
	everythingEsSortArgs,
	everythingHttpSortParams,
} from "src/features/search/everything/everythingSort";
import { isSearchSortedMode, paletteSortKeys } from "src/core/paletteSorting";

describe("Everything の並べ替え", () => {
	it("HTTP サーバーには sort と ascending で渡します", () => {
		expect(everythingHttpSortParams({ key: "modified", desc: true })).toEqual([
			["sort", "date_modified"],
			["ascending", "0"],
		]);
		expect(everythingHttpSortParams({ key: "name", desc: false })).toEqual([
			["sort", "name"],
			["ascending", "1"],
		]);
	});

	it("es.exe には -sort と向きのスイッチで渡します", () => {
		expect(everythingEsSortArgs({ key: "path", desc: false })).toEqual([
			"-sort",
			"path",
			"-sort-ascending",
		]);
		expect(everythingEsSortArgs({ key: "modified", desc: true })).toEqual([
			"-sort",
			"date-modified",
			"-sort-descending",
		]);
	});

	it("既定の順序と、Everything が知らないキーは何も渡しません", () => {
		expect(everythingHttpSortParams(undefined)).toEqual([]);
		expect(everythingEsSortArgs({ key: "prior", desc: true })).toEqual([]);
	});

	it("並べ替えのメニューは、Everything が並べ替えられるキーだけを出します", () => {
		expect(paletteSortKeys("everything")).toEqual(["name", "path", "modified"]);
		expect(paletteSortKeys("file")).toContain("prior");
		expect(isSearchSortedMode("everything")).toBe(true);
		expect(isSearchSortedMode("file")).toBe(false);
	});
});
