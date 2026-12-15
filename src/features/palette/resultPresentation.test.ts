import type { App } from "obsidian";
import { describe, expect, it, vi } from "vitest";
import {
	matchedMetadataPresentation,
	toPaletteSelectionItem,
} from "src/features/palette/resultPresentation";

vi.mock("obsidian", () => ({ TFile: class {}, normalizePath: (path: string) => path }));

describe("一致したメタデータのプレゼンテーション", () => {
	it("組み合わせられるチップを制限し、一致するすべてのメタデータをツールチップに保持します", () => {
		expect(
			matchedMetadataPresentation(
				["#project"],
				["roadmap", "planning", "milestone", "schedule"],
			),
		).toEqual({
			tags: ["#project", "roadmap", "planning", "+2"],
			tagsTitle: "タグ: #project\nキーワード: roadmap, planning, milestone, schedule",
		});
		expect(matchedMetadataPresentation([])).toEqual({});
	});

	it("一致したプロパティを先頭のチップに出し、ツールチップに1行ずつ並べます", () => {
		expect(
			matchedMetadataPresentation(["#project"], [], ["status: done", "due: 2026-12-31"]),
		).toEqual({
			tags: ["status: done", "due: 2026-12-31", "#project"],
			tagsTitle: "プロパティ:\nstatus: done\ndue: 2026-12-31\nタグ: #project",
		});
	});

	it("ハッシュを追加せずに、ファイル名の下にあるキーワードのみのヒットを表示します", () => {
		const item = toPaletteSelectionItem(
			{} as App,
			{
				id: "note.md",
				mode: "file",
				primary: "note",
				secondary: "note.md",
				icon: "file-text",
				vaultPath: "note.md",
				matchedKeywords: ["宇宙", "星空観察"],
			},
			{ openExternalMarkdownInObsidian: true },
		);
		expect(item).toMatchObject({
			label: "note",
			tags: ["宇宙", "星空観察"],
			tagsTitle: "キーワード: 宇宙, 星空観察",
		});
	});
});

describe("ブックマークのプレゼンテーション", () => {
	const bookmark = (pinned?: boolean) =>
		toPaletteSelectionItem(
			{} as App,
			{
				id: "bookmark:file:a.md",
				mode: "bookmark",
				kind: "file",
				primary: "a",
				secondary: "a.md",
				icon: "bookmark",
				pinned,
			},
			{ openExternalMarkdownInObsidian: true },
		);

	it("ピン留めされた行には、ピンの印を付ける", () => {
		expect(bookmark(true).pinned).toBe(true);
		expect(bookmark(false).pinned).toBe(false);
		expect(bookmark(undefined).pinned).toBe(false);
	});
});

describe("モードの行の印", () => {
	it("エイリアスは状態のバッジではなく、押すキーとして出します", () => {
		const item = toPaletteSelectionItem(
			{} as App,
			{
				id: "mode:notes",
				mode: "mode-entry",
				modeId: "notes",
				primary: "ノート",
				secondary: "Obsidian",
				icon: "files",
				alias: "n",
			} as never,
			{ openExternalMarkdownInObsidian: true, pinned: true },
		);
		expect(item).toMatchObject({ shortcut: "n", pinned: true });
		expect(item.badge).toBeUndefined();
	});
});
