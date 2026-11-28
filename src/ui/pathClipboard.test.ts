import type { PaletteMenu } from "src/ui/paletteMenu";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { addCopyPathMenuItems, addCopyPathSubmenu, type CopyablePaths } from "src/ui/pathClipboard";

vi.mock("obsidian", () => ({ Notice: class {} }));

const written: string[] = [];

beforeEach(() => {
	written.length = 0;
	vi.stubGlobal("navigator", {
		clipboard: {
			writeText: async (text: string) => {
				written.push(text);
			},
		},
	});
});

const SEPARATOR = "---";

/** 区切り線を含む並びと、項目ごとのクリック処理と、サブメニューの項目名を記録するメニュー。 */
function fakeMenu() {
	const titles: string[] = [];
	const clicks = new Map<string, () => void>();
	const submenus = new Map<string, string[]>();
	const make = (record: string[]): PaletteMenu =>
		({
			addItem: (configure: (item: unknown) => void) => {
				let title = "";
				const item = {
					setTitle: (value: string) => {
						title = value;
						record.push(value);
						return item;
					},
					setIcon: () => item,
					setAccessKey: () => item,
					setSearchTerms: () => item,
					setSubmenu: () => {
						const children: string[] = [];
						submenus.set(title, children);
						return make(children);
					},
					onClick: (callback: () => void) => {
						clicks.set(title, callback);
						return item;
					},
				};
				configure(item);
			},
			addSeparator: () => void record.push(SEPARATOR),
		}) as unknown as PaletteMenu;
	return { menu: make(titles), titles, clicks, submenus };
}

async function settle(): Promise<void> {
	await new Promise((resolve) => setTimeout(resolve, 0));
}

const NOTE: CopyablePaths = {
	fileName: "Note.md",
	relativePath: "dir/Note.md",
	absolutePath: "C:/vault/dir/Note.md",
};
const OTHER: CopyablePaths = {
	fileName: "Other.md",
	relativePath: "dir/Other.md",
	absolutePath: "C:/vault/dir/Other.md",
};

describe("addCopyPathMenuItems", () => {
	it("1件なら、区切り線のあとに単数の項目を並べる", () => {
		const { menu, titles } = fakeMenu();
		addCopyPathMenuItems(menu, [NOTE]);
		expect(titles).toEqual([
			SEPARATOR,
			"ファイル名をコピー",
			"相対パスをコピー",
			"絶対パスをコピー",
		]);
	});

	it("複数件なら、同じ並びで「まとめてコピー」の項目を出す", () => {
		const { menu, titles } = fakeMenu();
		addCopyPathMenuItems(menu, [NOTE, OTHER]);
		expect(titles).toEqual([
			SEPARATOR,
			"ファイル名をまとめてコピー",
			"相対パスをまとめてコピー",
			"絶対パスをまとめてコピー",
		]);
	});

	it("コピーできるパスが1つもなければ、区切り線も出さない", () => {
		const { menu, titles } = fakeMenu();
		addCopyPathMenuItems(menu, [{}, {}]);
		expect(titles).toEqual([]);
	});

	it("パスがない項目は出さない(絶対パスがない端末など)", () => {
		const { menu, titles } = fakeMenu();
		addCopyPathMenuItems(menu, [{ fileName: "a.md", relativePath: "a.md" }]);
		expect(titles).toEqual([SEPARATOR, "ファイル名をコピー", "相対パスをコピー"]);
	});

	it("1件を選ぶと、そのパスをそのままコピーする", async () => {
		const { menu, clicks } = fakeMenu();
		addCopyPathMenuItems(menu, [NOTE]);
		clicks.get("相対パスをコピー")!();
		await settle();
		expect(written).toEqual(["dir/Note.md"]);
	});

	it("複数件を選ぶと、パスを改行で区切ってコピーし、パスのない対象は飛ばす", async () => {
		const { menu, clicks } = fakeMenu();
		addCopyPathMenuItems(menu, [NOTE, { fileName: "x.md" }, OTHER]);
		clicks.get("相対パスをまとめてコピー")!();
		await settle();
		expect(written).toEqual(["dir/Note.md\ndir/Other.md"]);
	});

	it("同じ名前のファイルが重なったら、1行にまとめる", async () => {
		const { menu, clicks } = fakeMenu();
		addCopyPathMenuItems(menu, [
			{ fileName: "Note.md", relativePath: "a/Note.md" },
			{ fileName: "Note.md", relativePath: "b/Note.md" },
		]);
		clicks.get("ファイル名をまとめてコピー")!();
		await settle();
		expect(written).toEqual(["Note.md"]);
	});
});

describe("addCopyPathSubmenu", () => {
	it("2つ以上なら「パスをコピー」に畳み、区切り線は引かない", () => {
		const { menu, titles, submenus } = fakeMenu();
		addCopyPathSubmenu(menu, [NOTE]);
		expect(titles).toEqual(["パスをコピー"]);
		expect(submenus.get("パスをコピー")).toEqual([
			"ファイル名をコピー",
			"相対パスをコピー",
			"絶対パスをコピー",
		]);
	});

	it("複数件でも、単数と同じ「パスをコピー」に畳み、中の項目を複数用にする", () => {
		const { menu, titles, submenus } = fakeMenu();
		addCopyPathSubmenu(menu, [NOTE, OTHER]);
		expect(titles).toEqual(["パスをコピー"]);
		expect(submenus.get("パスをコピー")).toEqual([
			"ファイル名をまとめてコピー",
			"相対パスをまとめてコピー",
			"絶対パスをまとめてコピー",
		]);
	});

	it("1つだけなら畳まずにそのまま出す", () => {
		const { menu, titles, submenus } = fakeMenu();
		addCopyPathSubmenu(menu, [{ relativePath: "a.md" }]);
		expect(titles).toEqual(["相対パスをコピー"]);
		expect(submenus.size).toBe(0);
	});
});
