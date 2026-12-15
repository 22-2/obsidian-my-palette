import { MarkdownView, TFile, type App, type WorkspaceLeaf } from "obsidian";
import { describe, expect, it, vi } from "vitest";
import type MyPalettePlugin from "src/main";
import type { GitFileResult, PaletteResult } from "src/core/results";
import { executePaletteResult } from "src/features/palette/executePaletteResult";
import { openPaletteResultInBackground } from "src/features/palette/backgroundResultActions";
import { openGitFile } from "src/features/git/gitUi";

vi.mock("src/features/git/gitUi", () => ({ openGitFile: vi.fn().mockResolvedValue(undefined) }));

vi.mock("obsidian", async () => ({
	...(await import("src/ui/testing/obsidianDom")),
	TFile: class {
		path = "Note.md";
	},
	Notice: class {},
	MarkdownView: class {},
	normalizePath: (path: string) => path,
	Platform: { isDesktopApp: true },
}));

vi.mock("src/platform/externalOpen", () => ({
	openInExternalEditor: vi.fn().mockResolvedValue(null),
}));

vi.mock("src/features/tags/insertTags", () => ({ insertTags: vi.fn() }));
vi.mock("src/features/properties/propertyValueSelector", () => ({ editListProperty: vi.fn() }));
vi.mock("src/features/properties/propertyInputSelector", () => ({ editPropertyValue: vi.fn() }));

function fixture() {
	const file = new TFile();
	const leaf = {
		openFile: vi.fn().mockResolvedValue(undefined),
		getViewState: () => ({ pinned: false }),
		view: { editor: { setCursor: vi.fn() } },
	};
	const workspace = {
		getLeaf: vi.fn().mockReturnValue(leaf),
		iterateAllLeaves: vi.fn(),
		revealLeaf: vi.fn().mockResolvedValue(undefined),
		setActiveLeaf: vi.fn(),
	};
	const app = {
		workspace,
		vault: {
			getConfig: () => [],
			getAbstractFileByPath: () => file,
			adapter: { fs: { promises: { stat: vi.fn().mockResolvedValue({}) } } },
		},
	} as unknown as App;
	const plugin = {
		app,
		settings: { openExternalMarkdownInObsidian: true, focusExistingTab: true },
		recordResultUsage: vi.fn(),
	} as unknown as MyPalettePlugin;
	const options = { active: true, closeWhenDone: false, close: vi.fn(), showError: vi.fn() };
	return { file, leaf, workspace, plugin, options };
}

function result(
	mode: "file" | "everything" | "bookmark" | "smart" | "link" | "backlink",
	file: TFile,
): PaletteResult {
	const common = { id: "note", primary: "Note", secondary: "", icon: "file" };
	switch (mode) {
		case "file":
			return { ...common, mode, vaultPath: file.path };
		case "everything":
			return {
				...common,
				mode,
				absolutePath: "C:/vault/Note.md",
				vaultPath: file.path,
				scope: "vault",
				kind: "file",
				attributes: "",
			};
		case "bookmark":
			return { ...common, mode, kind: "file", file };
		case "smart":
			return { ...common, mode, file, score: 1 };
		default:
			return { ...common, mode, file, line: 17 };
	}
}

it("opens only Git file results in an inactive read-only tab", async () => {
	const f = fixture();
	const file = { mode: "git", kind: "file" } as GitFileResult;
	vi.mocked(openGitFile).mockClear();
	expect(await openPaletteResultInBackground(f.plugin, file)).toBe(true);
	expect(openGitFile).toHaveBeenCalledExactlyOnceWith(f.plugin.app, file, false, false);
	expect(
		await openPaletteResultInBackground(f.plugin, {
			mode: "git",
			kind: "commit",
		} as PaletteResult),
	).toBe(false);
	expect(openGitFile).toHaveBeenCalledTimes(1);
});

describe("メモの開始フォーカス", () => {
	it.each(["file", "everything", "bookmark", "smart", "link", "backlink"] as const)(
		"reveals and focuses the opened %s result",
		async (mode) => {
			const f = fixture();
			await executePaletteResult(f.plugin, result(mode, f.file), "primary", f.options);
			expect(f.leaf.openFile).toHaveBeenCalledWith(f.file, { active: true });
			expect(f.workspace.revealLeaf).toHaveBeenCalledExactlyOnceWith(f.leaf);
			expect(f.workspace.setActiveLeaf).toHaveBeenCalledExactlyOnceWith(f.leaf, {
				focus: true,
			});
			if (mode === "link" || mode === "backlink")
				expect(f.leaf.view.editor.setCursor).toHaveBeenCalledWith({ line: 17, ch: 0 });
		},
	);
	it("moves to the heading line, centers it, and highlights it", async () => {
		const f = fixture();
		const editor = {
			getLine: vi.fn().mockReturnValue("## Details"),
			setCursor: vi.fn(),
			scrollIntoView: vi.fn(),
		};
		const highlightSearchMatches = vi.fn();
		// 実際の MarkdownView の生成には Leaf が要るので、プロトタイプだけを持つ空のビューを使う。
		const view = Object.assign(Object.create(MarkdownView.prototype) as MarkdownView, {
			editor,
			editMode: { highlightSearchMatches },
		});
		Object.assign(f.leaf, { view });
		const heading: PaletteResult = {
			id: "heading:Note.md:4",
			mode: "heading",
			primary: "Details",
			secondary: "5 行目",
			icon: "heading",
			file: f.file,
			line: 4,
			level: 2,
		};
		await executePaletteResult(f.plugin, heading, "primary", f.options);
		const range = { from: { line: 4, ch: 0 }, to: { line: 4, ch: 10 } };
		expect(editor.setCursor).toHaveBeenCalledWith({ line: 4, ch: 0 });
		expect(editor.scrollIntoView).toHaveBeenCalledWith(range, true);
		await vi.waitFor(() => expect(highlightSearchMatches).toHaveBeenCalledWith([range]));
		expect(f.plugin.recordResultUsage).toHaveBeenCalledWith(heading);
	});
	it("Everything の本文検索で実際に開いたノートの一致箇所を強調する", async () => {
		const f = fixture();
		const highlightSearchMatches = vi.fn();
		const editor = {
			getValue: () => "one 約束\ntwo 約束",
			offsetToPos: (offset: number) =>
				offset < 7 ? { line: 0, ch: offset } : { line: 1, ch: offset - 7 },
			scrollIntoView: vi.fn(),
		};
		const view = Object.assign(Object.create(MarkdownView.prototype) as MarkdownView, {
			editor,
			getMode: () => "source",
			editMode: { highlightSearchMatches },
		});
		Object.assign(f.leaf, { view });
		await executePaletteResult(f.plugin, result("everything", f.file), "primary", {
			...f.options,
			search: { mode: "everything", query: "content:約束" },
		});
		const ranges = [
			{ from: { line: 0, ch: 4 }, to: { line: 0, ch: 6 } },
			{ from: { line: 1, ch: 4 }, to: { line: 1, ch: 6 } },
		];
		expect(editor.scrollIntoView).toHaveBeenCalledWith(ranges[0], true);
		await vi.waitFor(() => expect(highlightSearchMatches).toHaveBeenCalledWith(ranges));
	});

	it("プロパティ欄がなければ、ノートの [key:value] に一致したフロントマターの行を強調する", async () => {
		const f = fixture();
		const highlightSearchMatches = vi.fn();
		const lines = ["---", "status: done", "title: x", "---", "body"];
		const editor = {
			getValue: () => lines.join("\n"),
			getLine: (line: number) => lines[line],
			scrollIntoView: vi.fn(),
		};
		const containerEl = {
			ownerDocument: { defaultView: { requestAnimationFrame: (run: () => void) => run() } },
			querySelectorAll: () => [],
		};
		const view = Object.assign(Object.create(MarkdownView.prototype) as MarkdownView, {
			editor,
			containerEl,
			getMode: () => "source",
			editMode: { highlightSearchMatches },
		});
		Object.assign(f.leaf, { view });
		await executePaletteResult(f.plugin, result("file", f.file), "primary", {
			...f.options,
			search: { mode: "file", query: "[status:done]" },
		});
		const range = { from: { line: 1, ch: 0 }, to: { line: 1, ch: 12 } };
		expect(editor.scrollIntoView).toHaveBeenCalledWith(range, true);
		await vi.waitFor(() => expect(highlightSearchMatches).toHaveBeenCalledWith([range]));
	});

	it("要求されたターゲットが固定されている場合にフォールバック リーフに焦点を当てます", async () => {
		const f = fixture();
		const pinned = { getViewState: () => ({ pinned: true }), openFile: vi.fn() };
		await executePaletteResult(f.plugin, result("file", f.file), "primary", {
			...f.options,
			targetLeaf: pinned as unknown as WorkspaceLeaf,
		});
		expect(pinned.openFile).not.toHaveBeenCalled();
		expect(f.workspace.setActiveLeaf).toHaveBeenCalledWith(f.leaf, { focus: true });
	});
	it.each(["alternate", "vertical", "horizontal"] as const)(
		"focuses the new destination for %s opens",
		async (action) => {
			const f = fixture();
			await executePaletteResult(f.plugin, result("file", f.file), action, f.options);
			expect(f.workspace.revealLeaf).toHaveBeenCalledWith(f.leaf);
			expect(f.workspace.setActiveLeaf).toHaveBeenCalledWith(f.leaf, { focus: true });
		},
	);
	it("エディターにフォーカスを当てずに ArrowRight プレビューを表示します", async () => {
		const f = fixture();
		await executePaletteResult(f.plugin, result("file", f.file), "primary", {
			...f.options,
			autoFocus: false,
		});
		expect(f.workspace.revealLeaf).toHaveBeenCalledWith(f.leaf);
		expect(f.workspace.setActiveLeaf).not.toHaveBeenCalled();
	});
	it("中クリックでバックグラウンドで開いたままにする", async () => {
		const f = fixture();
		await openPaletteResultInBackground(f.plugin, result("file", f.file));
		expect(f.leaf.openFile).toHaveBeenCalledWith(f.file, { active: false });
		expect(f.workspace.revealLeaf).not.toHaveBeenCalled();
		expect(f.workspace.setActiveLeaf).not.toHaveBeenCalled();
	});
	it("明示的な新しいタブ ポリシーを外部の Markdown 開口部に渡します", async () => {
		const f = fixture();
		f.plugin.openExternalMarkdown = vi.fn().mockResolvedValue(undefined);
		const external: PaletteResult = {
			id: "external",
			mode: "everything",
			primary: "Outside",
			secondary: "",
			icon: "file",
			absolutePath: "C:/outside.md",
			scope: "directory",
			kind: "file",
			attributes: "",
		};
		await executePaletteResult(f.plugin, external, "primary", {
			...f.options,
			targetLeaf: f.leaf as unknown as WorkspaceLeaf,
			reuseExternalMarkdownLeaf: false,
		});
		expect(f.plugin.openExternalMarkdown).toHaveBeenCalledExactlyOnceWith(
			"C:/outside.md",
			"primary",
			true,
			true,
			f.leaf,
			false,
		);
	});
	it("オープンに失敗した後、宛先に焦点を当てません", async () => {
		const f = fixture();
		f.leaf.openFile.mockRejectedValue(new Error("open failed"));
		await expect(
			executePaletteResult(f.plugin, result("file", f.file), "primary", f.options),
		).rejects.toThrow("open failed");
		expect(f.workspace.revealLeaf).not.toHaveBeenCalled();
		expect(f.workspace.setActiveLeaf).not.toHaveBeenCalled();
	});

	it("外部エディタでプラグインフォルダーを開きます", async () => {
		const f = fixture();
		const { openInExternalEditor } = await import("src/platform/externalOpen");
		const pluginResult: PaletteResult = {
			id: "plugin:alpha",
			mode: "plugin",
			primary: "Alpha Plugin",
			secondary: "alpha 1.0.0",
			icon: "puzzle",
			pluginId: "alpha",
			absolutePath: "C:/vault/cfg/plugins/alpha",
			vaultPath: "cfg/plugins/alpha",
			enabled: true,
			hasSettings: true,
		};
		await executePaletteResult(f.plugin, pluginResult, "primary", f.options);
		expect(openInExternalEditor).toHaveBeenCalledExactlyOnceWith("C:/vault/cfg/plugins/alpha");
		expect(f.options.close).not.toHaveBeenCalled();
	});

	it("外部エディタでスニペット ファイルを開きます", async () => {
		const f = fixture();
		const { openInExternalEditor } = await import("src/platform/externalOpen");
		const snippetResult: PaletteResult = {
			id: "snippet:alpha.css",
			mode: "snippet",
			primary: "alpha",
			secondary: "Enabled",
			icon: "paintbrush",
			snippetName: "alpha.css",
			absolutePath: "C:/vault/cfg/snippets/alpha.css",
			vaultPath: "cfg/snippets/alpha.css",
			isFolder: false,
			enabled: true,
		};
		await executePaletteResult(f.plugin, snippetResult, "primary", f.options);
		expect(openInExternalEditor).toHaveBeenCalledWith("C:/vault/cfg/snippets/alpha.css");
	});
});
