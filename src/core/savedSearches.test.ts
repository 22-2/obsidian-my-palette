import { expect, it } from "vitest";
import { mergeSettings } from "src/settings/mergeSettings";

it("古い設定では保存した検索の一覧を空にする", () => {
	expect(mergeSettings({}).savedSearches).toEqual([]);
});

it("検索語と並べ替えを復元し、壊れた項目や重複したIDを読み飛ばす", () => {
	const entry = {
		id: "first",
		name: " 執筆中 ",
		modeId: "notes",
		query: "path:Drafts #wip ",
		includeIgnored: true,
		sorting: { key: "modified", desc: true },
	};
	const { savedSearches } = mergeSettings({
		savedSearches: [null, { ...entry, modeId: "unknown" }, entry, entry],
	});
	expect(savedSearches).toEqual([{ ...entry, name: "執筆中" }]);
});
