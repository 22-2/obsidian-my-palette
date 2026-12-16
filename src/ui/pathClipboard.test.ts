import { beforeEach, describe, expect, it, vi } from "vitest";
import { addCopyPathMenuItems, addCopyPathSubmenu, type CopyablePaths } from "src/ui/pathClipboard";
import { recordingMenu, SEPARATOR } from "src/ui/testing/recordingMenu";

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
		const { menu, titles } = recordingMenu();
		addCopyPathMenuItems(menu, [NOTE]);
		expect(titles).toEqual([
			SEPARATOR,
			"ファイル名をコピー",
			"相対パスをコピー",
			"絶対パスをコピー",
		]);
	});

	it("複数件なら、同じ並びで「まとめてコピー」の項目を出す", () => {
		const { menu, titles } = recordingMenu();
		addCopyPathMenuItems(menu, [NOTE, OTHER]);
		expect(titles).toEqual([
			SEPARATOR,
			"ファイル名をまとめてコピー",
			"相対パスをまとめてコピー",
			"絶対パスをまとめてコピー",
		]);
	});

	it("コピーできるパスが1つもなければ、区切り線も出さない", () => {
		const { menu, titles } = recordingMenu();
		addCopyPathMenuItems(menu, [{}, {}]);
		expect(titles).toEqual([]);
	});

	it("パスがない項目は出さない(絶対パスがない端末など)", () => {
		const { menu, titles } = recordingMenu();
		addCopyPathMenuItems(menu, [{ fileName: "a.md", relativePath: "a.md" }]);
		expect(titles).toEqual([SEPARATOR, "ファイル名をコピー", "相対パスをコピー"]);
	});

	it("1件を選ぶと、そのパスをそのままコピーする", async () => {
		const { menu, clicks } = recordingMenu();
		addCopyPathMenuItems(menu, [NOTE]);
		clicks.get("相対パスをコピー")!();
		await settle();
		expect(written).toEqual(["dir/Note.md"]);
	});

	it("複数件を選ぶと、パスを改行で区切ってコピーし、パスのない対象は飛ばす", async () => {
		const { menu, clicks } = recordingMenu();
		addCopyPathMenuItems(menu, [NOTE, { fileName: "x.md" }, OTHER]);
		clicks.get("相対パスをまとめてコピー")!();
		await settle();
		expect(written).toEqual(["dir/Note.md\ndir/Other.md"]);
	});

	it("同じ名前のファイルが重なったら、1行にまとめる", async () => {
		const { menu, clicks } = recordingMenu();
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
		const { menu, titles, submenus } = recordingMenu();
		addCopyPathSubmenu(menu, [NOTE]);
		expect(titles).toEqual(["パスをコピー"]);
		expect(submenus.get("パスをコピー")).toEqual([
			"ファイル名をコピー",
			"相対パスをコピー",
			"絶対パスをコピー",
		]);
	});

	it("複数件でも、単数と同じ「パスをコピー」に畳み、中の項目を複数用にする", () => {
		const { menu, titles, submenus } = recordingMenu();
		addCopyPathSubmenu(menu, [NOTE, OTHER]);
		expect(titles).toEqual(["パスをコピー"]);
		expect(submenus.get("パスをコピー")).toEqual([
			"ファイル名をまとめてコピー",
			"相対パスをまとめてコピー",
			"絶対パスをまとめてコピー",
		]);
	});

	it("1つだけなら畳まずにそのまま出す", () => {
		const { menu, titles, submenus } = recordingMenu();
		addCopyPathSubmenu(menu, [{ relativePath: "a.md" }]);
		expect(titles).toEqual(["相対パスをコピー"]);
		expect(submenus.size).toBe(0);
	});
});
