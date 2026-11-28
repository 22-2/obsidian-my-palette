import type { PaletteMenu } from "src/ui/paletteMenu";
import { beforeEach, describe, expect, it, vi } from "vitest";
import {
	addCopyEntries,
	addFoldedCopyEntries,
	copyEntries,
	type CopyOperation,
} from "src/ui/copyOperations";
import type { MenuAction } from "src/ui/menuActions";

const hoisted = vi.hoisted(() => ({ notices: [] as string[] }));

vi.mock("obsidian", () => ({
	Notice: class {
		constructor(message: string) {
			hoisted.notices.push(message);
		}
	},
}));

vi.mock("src/core/logger", () => ({ logger: { error: vi.fn() } }));

const written: string[] = [];
let clipboardFails = false;

beforeEach(() => {
	hoisted.notices.length = 0;
	written.length = 0;
	clipboardFails = false;
	vi.stubGlobal("navigator", {
		clipboard: {
			writeText: async (text: string) => {
				if (clipboardFails) throw new Error("denied");
				written.push(text);
			},
		},
	});
});

const COPY: MenuAction = { title: "リンクをコピー", icon: "link", id: "copy-link" };
const COPY_ALL: MenuAction = { title: "リンクをまとめてコピー", icon: "link", id: "copy-links" };

interface Target {
	name: string;
	link?: string;
}

const linkOperation: CopyOperation<Target> = {
	action: COPY,
	multipleAction: COPY_ALL,
	available: (target) => Boolean(target.link),
	value: (target) => target.link ?? "",
};

/** 項目名と、項目ごとのクリック処理を記録するメニュー。サブメニューは項目名ごとに記録する。 */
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
		}) as unknown as PaletteMenu;
	return { menu: make(titles), titles, clicks, submenus };
}

/** クリップボードへの書き込みと通知が済むまで待つ。 */
async function settle(): Promise<void> {
	await new Promise((resolve) => setTimeout(resolve, 0));
}

describe("copyEntries", () => {
	it("1件を選んだときは、単数用の名前の項目を出す", () => {
		const entries = copyEntries([linkOperation], [{ name: "a", link: "L1" }]);
		expect(entries.map(({ action }) => action.title)).toEqual(["リンクをコピー"]);
	});

	it("2件以上を選んだときは、複数用の名前の項目を出す", () => {
		const entries = copyEntries([linkOperation], [{ name: "a", link: "L1" }, { name: "b" }]);
		expect(entries.map(({ action }) => action.title)).toEqual(["リンクをまとめてコピー"]);
	});

	it("複数用の名前を省いた操作は、複数件でも同じ名前で出す", () => {
		const entries = copyEntries(
			[{ action: COPY, value: (target: Target) => target.name }],
			[{ name: "a" }, { name: "b" }],
		);
		expect(entries.map(({ action }) => action.title)).toEqual(["リンクをコピー"]);
	});

	it("どの対象もコピーできない操作は出さない", () => {
		expect(copyEntries([linkOperation], [{ name: "a" }, { name: "b" }])).toEqual([]);
		expect(copyEntries([linkOperation], [])).toEqual([]);
	});

	it("一部の対象だけコピーできるなら項目を出し、コピーできる対象の値だけを改行でつなぐ", async () => {
		const [entry] = copyEntries(
			[linkOperation],
			[{ name: "a", link: "L1" }, { name: "b" }, { name: "c", link: "L3" }],
		);
		entry.run();
		await settle();
		expect(written).toEqual(["L1\nL3"]);
		expect(hoisted.notices).toEqual(["2 件の項目をコピーしました。"]);
	});

	it("1件なら値をそのままコピーして、パスをコピーした通知を出す", async () => {
		const [entry] = copyEntries([linkOperation], [{ name: "a", link: "L1" }]);
		entry.run();
		await settle();
		expect(written).toEqual(["L1"]);
		expect(hoisted.notices).toEqual(["パスをコピーしました。"]);
	});

	it("複数件で同じ値が重なったら、1行にまとめる", async () => {
		const [entry] = copyEntries(
			[{ action: COPY, value: () => "same" } satisfies CopyOperation<Target>],
			[{ name: "a" }, { name: "b" }, { name: "c" }],
		);
		entry.run();
		await settle();
		expect(written).toEqual(["same"]);
		expect(hoisted.notices).toEqual(["1 件の項目をコピーしました。"]);
	});

	it("空の値も、コピーできる値として扱う", async () => {
		const [entry] = copyEntries([{ action: COPY, value: () => "" }], [{ name: "empty" }]);
		entry.run();
		await settle();
		expect(written).toEqual([""]);
	});

	it("非同期の値は項目を選んだときに初めて取り出し、順序を保ってつなぐ", async () => {
		const value = vi.fn(async (target: Target) => {
			await new Promise((resolve) => setTimeout(resolve, target.name === "a" ? 10 : 0));
			return `content:${target.name}`;
		});
		const entries = copyEntries([{ action: COPY, value }], [{ name: "a" }, { name: "b" }]);
		expect(value).not.toHaveBeenCalled();
		entries[0].run();
		await new Promise((resolve) => setTimeout(resolve, 30));
		expect(written).toEqual(["content:a\ncontent:b"]);
	});

	it("値の取り出しが失敗したら、何もコピーせず理由を通知する", async () => {
		const [entry] = copyEntries(
			[
				{
					action: COPY,
					value: (target: Target) => {
						if (target.name === "b") return Promise.reject(new Error("読み取れません"));
						return target.name;
					},
				},
			],
			[{ name: "a" }, { name: "b" }],
		);
		entry.run();
		await settle();
		expect(written).toEqual([]);
		expect(hoisted.notices).toEqual(["読み取れません"]);
	});

	it("値の取り出しが同期的に投げても、通知にして何もコピーしない", async () => {
		const [entry] = copyEntries(
			[
				{
					action: COPY,
					value: (): string => {
						throw new Error("同期の失敗");
					},
				},
			],
			[{ name: "a" }],
		);
		entry.run();
		await settle();
		expect(written).toEqual([]);
		expect(hoisted.notices).toEqual(["同期の失敗"]);
	});

	it("クリップボードに書けなければ、コピーできなかった通知を出す", async () => {
		clipboardFails = true;
		const [single] = copyEntries([linkOperation], [{ name: "a", link: "L1" }]);
		single.run();
		await settle();
		const [multiple] = copyEntries(
			[linkOperation],
			[
				{ name: "a", link: "L1" },
				{ name: "b", link: "L2" },
			],
		);
		multiple.run();
		await settle();
		expect(hoisted.notices).toEqual([
			"パスをコピーできませんでした。",
			"選んだ項目をコピーできませんでした。",
		]);
	});

	it("メニューを組み立てたあとに対象の配列が変わっても、組み立てたときの対象をコピーする", async () => {
		const targets: Target[] = [
			{ name: "a", link: "L1" },
			{ name: "b", link: "L2" },
		];
		const [entry] = copyEntries([linkOperation], targets);
		targets.length = 0;
		entry.run();
		await settle();
		expect(written).toEqual(["L1\nL2"]);
	});
});

describe("メニューへの追加", () => {
	const operations: CopyOperation<Target>[] = [
		linkOperation,
		{ action: { title: "名前をコピー", icon: "copy" }, value: (target) => target.name },
	];
	const targets: Target[] = [{ name: "a", link: "L1" }];

	it("addCopyEntries は項目をそのまま並べ、選ぶとコピーする", async () => {
		const { menu, titles, clicks } = fakeMenu();
		addCopyEntries(menu, copyEntries(operations, targets));
		expect(titles).toEqual(["リンクをコピー", "名前をコピー"]);
		clicks.get("名前をコピー")!();
		await settle();
		expect(written).toEqual(["a"]);
	});

	it("addFoldedCopyEntries は、2つ以上なら既定の「パスをコピー」に畳む", () => {
		const { menu, titles, submenus } = fakeMenu();
		addFoldedCopyEntries(menu, copyEntries(operations, targets));
		expect(titles).toEqual(["パスをコピー"]);
		expect(submenus.get("パスをコピー")).toEqual(["リンクをコピー", "名前をコピー"]);
	});

	it("addFoldedCopyEntries は、渡されたサブメニューの項目に畳める", () => {
		const { menu, titles, submenus } = fakeMenu();
		addFoldedCopyEntries(menu, copyEntries(operations, targets), {
			title: "コピー",
			icon: "copy",
		});
		expect(titles).toEqual(["コピー"]);
		expect(submenus.get("コピー")).toHaveLength(2);
	});

	it("addFoldedCopyEntries は、1つだけなら畳まずにそのまま出す", () => {
		const { menu, titles, submenus } = fakeMenu();
		addFoldedCopyEntries(menu, copyEntries([operations[1]], targets));
		expect(titles).toEqual(["名前をコピー"]);
		expect(submenus.size).toBe(0);
	});

	it("addFoldedCopyEntries は、項目がなければ何も出さない", () => {
		const { menu, titles } = fakeMenu();
		addFoldedCopyEntries(menu, []);
		expect(titles).toEqual([]);
	});
});
