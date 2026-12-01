import { Notice, TFile, type App } from "obsidian";
import { beforeEach, describe, expect, it, vi } from "vitest";
import type { CanvasInternals } from "src/platform/obsidianInternals";
import type { PaletteResult } from "src/core/results";
import type { PaletteMenu } from "src/ui/paletteMenu";
import {
	addCanvasInsertMenuItem,
	insertFilesIntoCanvas,
} from "src/features/palette/actions/canvasInsertMenu";

vi.mock("obsidian", () => ({
	Notice: vi.fn(),
	TFile: class {
		constructor(public path: string) {}
	},
}));

const File = TFile as unknown as new (path: string) => TFile;

/** ファイルのカードを置く、キャンバスの代わり。置いた位置を記録し、カードの幅は 400 とする。 */
function fakeCanvas(center = { x: 100, y: 50 }) {
	const created: { path: string; x: number; y: number }[] = [];
	const canvas: CanvasInternals = {
		posCenter: () => center,
		createFileNode: ({ file, pos }) => {
			created.push({ path: file.path, x: pos.x, y: pos.y });
			return { width: 400, height: 300 };
		},
	};
	return { canvas, created };
}

/** 中央の領域で最後に使ったタブが `canvas` のキャンバスになっている App。`undefined` ならキャンバスは開いていない。 */
function fakeApp(canvas: CanvasInternals | undefined, paths: string[]) {
	const files = new Map(paths.map((path) => [path, new File(path)]));
	return {
		workspace: {
			getMostRecentLeaf: () =>
				canvas
					? { view: { getViewType: () => "canvas", canvas } }
					: { view: { getViewType: () => "markdown" } },
		},
		vault: { getAbstractFileByPath: (path: string) => files.get(path) ?? null },
	} as unknown as App;
}

function fileResult(path: string): PaletteResult {
	return {
		id: path,
		mode: "file",
		primary: path,
		secondary: "",
		icon: "file",
		vaultPath: path,
	};
}

function fakeMenu() {
	const clicks: (() => void)[] = [];
	const titles: string[] = [];
	const menu = {
		addItem: (configure: (item: unknown) => void) => {
			const item = {
				setTitle: (title: string) => {
					titles.push(title);
					return item;
				},
				setIcon: () => item,
				setAccessKey: () => item,
				onClick: (callback: () => void) => {
					clicks.push(callback);
					return item;
				},
			};
			configure(item);
		},
	} as unknown as PaletteMenu;
	return { menu, clicks, titles };
}

beforeEach(() => vi.mocked(Notice).mockClear());

describe("insertFilesIntoCanvas", () => {
	it("画面の中央を起点に、カードの幅と間隔だけずらして横に並べる", () => {
		const { canvas, created } = fakeCanvas({ x: 100, y: 50 });
		insertFilesIntoCanvas(canvas, [new File("a.md"), new File("b.md"), new File("c.png")]);

		expect(created).toEqual([
			{ path: "a.md", x: 100, y: 50 },
			{ path: "b.md", x: 530, y: 50 },
			{ path: "c.png", x: 960, y: 50 },
		]);
	});
});

describe("addCanvasInsertMenuItem", () => {
	it("キャンバスが開かれていなければ、項目を出さない", () => {
		const { menu, titles } = fakeMenu();
		addCanvasInsertMenuItem(fakeApp(undefined, ["a.md"]), menu, [fileResult("a.md")]);
		expect(titles).toEqual([]);
	});

	it("ファイルに解決できる結果がなければ、項目を出さない", () => {
		const { canvas } = fakeCanvas();
		const { menu, titles } = fakeMenu();
		// Vault にない結果と、ファイルではない結果だけを選んだ場合。
		const command: PaletteResult = {
			id: "command",
			mode: "command",
			primary: "Command",
			secondary: "",
			icon: "play",
			commandId: "command",
		};
		addCanvasInsertMenuItem(fakeApp(canvas, []), menu, [fileResult("gone.md"), command]);
		expect(titles).toEqual([]);
	});

	it("押すと、選んだファイルをキャンバスに置く。置く前にパレットを閉じる操作を呼ぶ", () => {
		const { canvas, created } = fakeCanvas();
		const { menu, clicks, titles } = fakeMenu();
		const order: string[] = [];
		const onSelected = vi.fn(() => order.push(`closed:${created.length}`));
		addCanvasInsertMenuItem(
			fakeApp(canvas, ["a.md", "b.md"]),
			menu,
			[fileResult("a.md"), fileResult("b.md")],
			onSelected,
		);
		expect(titles).toEqual(["キャンバスに挿入"]);

		clicks[0]();
		expect(order).toEqual(["closed:0"]);
		expect(created.map(({ path }) => path)).toEqual(["a.md", "b.md"]);
	});

	it("同じファイルを選んだ結果が重なっていても、カードは1枚だけ置く", () => {
		const { canvas, created } = fakeCanvas();
		const { menu, clicks } = fakeMenu();
		addCanvasInsertMenuItem(fakeApp(canvas, ["a.md"]), menu, [
			fileResult("a.md"),
			{ ...fileResult("a.md"), id: "again" },
		]);

		clicks[0]();
		expect(created).toHaveLength(1);
	});

	it("メニューを開いたあとにキャンバスが閉じていたら、何も置かず知らせる", () => {
		const { canvas, created } = fakeCanvas();
		const open = fakeApp(canvas, ["a.md"]);
		const { menu, clicks } = fakeMenu();
		addCanvasInsertMenuItem(open, menu, [fileResult("a.md")]);

		// 押すまでの間に、最後に使ったタブがキャンバスでなくなる。
		const closed = open.workspace as unknown as { getMostRecentLeaf: () => unknown };
		closed.getMostRecentLeaf = () => ({ view: { getViewType: () => "markdown" } });
		clicks[0]();

		expect(created).toEqual([]);
		expect(Notice).toHaveBeenCalledExactlyOnceWith(
			"ファイルを挿入するキャンバスを開いてください。",
		);
	});
});
