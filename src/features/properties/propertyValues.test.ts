import { Notice, type App, type TFile } from "obsidian";
import { describe, expect, it, vi } from "vitest";
import { applyListChanges, applyListChangesToFiles } from "src/features/properties/propertyValues";

vi.mock("obsidian", async () => ({
	...(await import("src/ui/testing/obsidianDom")),
	Notice: vi.fn(),
}));

const file = { path: "note.md", basename: "note" } as unknown as TFile;

function fakeApp(frontmatter: Record<string, unknown>, options: { fail?: boolean } = {}) {
	const written: Record<string, unknown> = { ...frontmatter };
	const app = {
		fileManager: {
			processFrontMatter: async (_file: TFile, fn: (fm: Record<string, unknown>) => void) => {
				if (options.fail) throw new Error("YAML");
				fn(written);
			},
		},
	} as unknown as App;
	return { app, written };
}

describe("リスト変更の適用", () => {
	it("保持された値の後に追加値を追加します", async () => {
		const { app, written } = fakeApp({ aliases: ["a", "b"] });
		const ok = await applyListChanges(app, file, "aliases", { add: ["c"], remove: ["a"] });
		expect(ok).toBe(true);
		expect(written.aliases).toEqual(["b", "c"]);
	});

	it("値が変更されたときに単一の文字列をリストに変換します", async () => {
		const { app, written } = fakeApp({ aliases: "a" });
		await applyListChanges(app, file, "aliases", { add: ["b"], remove: [] });
		expect(written.aliases).toEqual(["a", "b"]);
	});

	it("リストが空になったときにキーを削除します", async () => {
		const { app, written } = fakeApp({ cssclasses: ["x"] });
		await applyListChanges(app, file, "cssclasses", { add: [], remove: ["x"] });
		expect("cssclasses" in written).toBe(false);
	});

	it("失敗した書き込みを報告し、メモをそのまま保持します", async () => {
		vi.mocked(Notice).mockClear();
		const { app } = fakeApp({}, { fail: true });
		expect(await applyListChanges(app, file, "aliases", { add: ["a"], remove: [] })).toBe(
			false,
		);
		expect(vi.mocked(Notice)).toHaveBeenCalledExactlyOnceWith(
			"note のプロパティを更新できませんでした。コンソールを確認してください。",
		);
	});
});

describe("ファイルへのリスト変更の適用", () => {
	it("すべてのメモを書き、失敗しても書き続ける", async () => {
		const written: Record<string, Record<string, unknown>> = {
			"a.md": { aliases: ["x"] },
			"c.md": {},
		};
		const app = {
			fileManager: {
				processFrontMatter: async (
					target: TFile,
					fn: (fm: Record<string, unknown>) => void,
				) => {
					if (target.path === "b.md") throw new Error("YAML");
					fn(written[target.path]);
				},
			},
		} as unknown as App;
		const files = ["a.md", "b.md", "c.md"].map((path) => ({ path }) as unknown as TFile);
		const result = await applyListChangesToFiles(app, files, "aliases", {
			add: ["y"],
			remove: ["x"],
		});
		expect(result).toEqual({ updated: 2, failed: 1 });
		expect(written["a.md"].aliases).toEqual(["y"]);
		expect(written["c.md"].aliases).toEqual(["y"]);
	});
});
