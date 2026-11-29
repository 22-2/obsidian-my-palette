import type { App } from "obsidian";
import { expect, it, vi } from "vitest";
import type MyPalettePlugin from "src/main";
import type { BookmarkEntry } from "src/core/bookmarkEntry";
import type { PaletteMenu } from "src/ui/paletteMenu";
import { addBookmarkModeMenuItems } from "src/features/palette/actions/bookmarkModeMenu";

const hoisted = vi.hoisted(() => ({
	notices: [] as string[],
	nameModals: [] as { destination: string; onSubmit: (title: string) => void }[],
	copied: [] as string[][],
}));

vi.mock("obsidian", () => ({
	Notice: class {
		constructor(message: string) {
			hoisted.notices.push(message);
		}
	},
}));
vi.mock("src/features/search/bookmark/BookmarkGroupModal", () => ({
	BookmarkGroupNameModal: vi.fn(function (
		this: { open: () => void },
		_app: unknown,
		destination: string,
		onSubmit: (title: string) => void,
	) {
		hoisted.nameModals.push({ destination, onSubmit });
		this.open = vi.fn();
	}),
}));
vi.mock("src/ui/copyOperations", () => ({
	copyPathListToClipboard: vi.fn(async (values: string[]) => void hoisted.copied.push(values)),
}));

const ADD = "ブックマークに追加";
const ADD_ACTIVE = "アクティブなノート";
const CREATE_NOTE = "新しいノートを作成";
const ADD_BASE = "Base に表示中のファイル";
const NEW_GROUP = "グループを作成…";
const COPY_PATHS = "グループ内のファイルのパスをコピー";

interface SetupOptions {
	enabled?: boolean;
	active?: string;
	/** 指定すると、そのファイルを表示している Base のタブが開いている。 */
	baseFiles?: string[];
}

function setup(options: SetupOptions = {}) {
	hoisted.notices.length = 0;
	hoisted.nameModals.length = 0;
	hoisted.copied.length = 0;
	const a: BookmarkEntry = { type: "file", path: "a.md" };
	const inner: BookmarkEntry = { type: "group", title: "Inner", items: [] };
	const work: BookmarkEntry = {
		type: "group",
		title: "Work",
		items: [{ type: "file", path: "w.md" }, inner],
	};
	const instance = {
		items: [a, work],
		addItem: vi.fn((item: BookmarkEntry, parent?: BookmarkEntry) =>
			(parent ? (parent.items ??= []) : instance.items).push(item),
		),
		onItemsChanged: vi.fn(),
		removeItem: vi.fn(),
	};
	const created: string[] = [];
	const openFile = vi.fn();
	const baseRows = (options.baseFiles ?? []).map((path) => ({ file: { path } }));
	const baseLeaf = { view: { controller: { view: { data: { data: baseRows } } } } };
	const app = {
		internalPlugins: {
			getEnabledPluginById: () => (options.enabled === false ? null : instance),
		},
		workspace: {
			getActiveFile: () => (options.active ? { path: options.active } : null),
			getLeavesOfType: () => (options.baseFiles ? [baseLeaf] : []),
			getMostRecentLeaf: () => null,
			getLeaf: () => ({ openFile }),
		},
		fileManager: { getNewFileParent: () => ({ path: "Inbox", isRoot: () => false }) },
		vault: {
			getAbstractFileByPath: (path: string) =>
				path === "Inbox/無題.md" ? ({ path } as unknown) : null,
			create: vi.fn(async (path: string) => {
				created.push(path);
				return { path };
			}),
		},
	} as unknown as App;

	const actions = new Map<string, () => void>();
	const titles: string[] = [];
	function fakeMenu(): PaletteMenu {
		return {
			addItem: (configure: (item: unknown) => void) => {
				let title = "";
				const item = {
					setTitle: (value: string) => {
						title = value;
						titles.push(value);
						return item;
					},
					setIcon: () => item,
					setSubmenu: () => fakeMenu(),
					onClick: (callback: () => void) => {
						actions.set(title, callback);
						return item;
					},
				};
				configure(item);
			},
			addSeparator: vi.fn(),
		} as unknown as PaletteMenu;
	}
	const changed = vi.fn();
	const done = vi.fn();
	const add = (groupPath: readonly number[] = []) =>
		addBookmarkModeMenuItems({
			menu: fakeMenu(),
			plugin: { app } as MyPalettePlugin,
			groupPath,
			onBookmarksChanged: changed,
			onNoteActionDone: done,
		});
	return { work, inner, instance, actions, titles, add, changed, done, created, openFile };
}

it("ブックマークプラグインがオフなら、何も加えない", () => {
	const s = setup({ enabled: false });
	s.add();
	expect(s.titles).toEqual([]);
});

it("グループが無くなっていたら、何も加えない", () => {
	const s = setup();
	s.add([9]);
	expect(s.titles).toEqual([]);
});

it("追加の項目をサブメニューにまとめ、グループの作成とパスのコピーを並べる", () => {
	const s = setup();
	s.add();
	expect(s.titles).toEqual([ADD, ADD_ACTIVE, CREATE_NOTE, ADD_BASE, NEW_GROUP, COPY_PATHS]);
});

it("ファイルの無いグループでは、パスのコピーを出さない", () => {
	const s = setup();
	s.add([1, 1]);
	expect(s.titles).not.toContain(COPY_PATHS);
});

it("アクティブなノートを、見ているグループへ追加し、重複は飛ばす", () => {
	const s = setup({ active: "n.md" });
	s.add([1]);
	s.actions.get(ADD_ACTIVE)!();
	expect(s.work.items).toContainEqual(expect.objectContaining({ type: "file", path: "n.md" }));
	expect(s.changed).toHaveBeenCalledOnce();
	expect(hoisted.notices.at(-1)).toContain("Work");

	s.actions.get(ADD_ACTIVE)!();
	expect(s.changed).toHaveBeenCalledOnce();
	expect(hoisted.notices.at(-1)).toContain("すでにブックマークされています");
});

it("アクティブなノートが無ければ案内する", () => {
	const s = setup();
	s.add();
	s.actions.get(ADD_ACTIVE)!();
	expect(hoisted.notices).toEqual(["追加できるアクティブなノートがありません"]);
	expect(s.changed).not.toHaveBeenCalled();
});

it("ツリービューで入っていないときは、最上位へ追加する", () => {
	const s = setup({ active: "n.md" });
	s.add();
	s.actions.get(ADD_ACTIVE)!();
	expect(s.instance.items).toContainEqual(expect.objectContaining({ path: "n.md" }));
	expect(hoisted.notices.at(-1)).toContain("最上位");
});

it("新しいノートを、重複しない名前で作って追加し、開いてパレットを閉じる", async () => {
	const s = setup({ active: "x.md" });
	s.add([1]);
	s.actions.get(CREATE_NOTE)!();
	await vi.waitFor(() => expect(s.done).toHaveBeenCalledOnce());
	// 「無題」は既にあるので、番号を付ける。
	expect(s.created).toEqual(["Inbox/無題 1.md"]);
	expect(s.work.items).toContainEqual(
		expect.objectContaining({ type: "file", path: "Inbox/無題 1.md" }),
	);
	expect(s.openFile).toHaveBeenCalledOnce();
});

it("Base に表示中のファイルを、まとめて追加し、すでにあるものは飛ばす", () => {
	const s = setup({ baseFiles: ["b1.md", "b2.md", "a.md"] });
	s.add();
	s.actions.get(ADD_BASE)!();
	const paths = s.instance.items.map((item) => item.path);
	expect(paths).toEqual(["a.md", undefined, "b1.md", "b2.md"]);
	expect(hoisted.notices.at(-1)).toContain("1 件はすでにありました");
});

it("Base が開かれていなければ案内する", () => {
	const s = setup();
	s.add();
	s.actions.get(ADD_BASE)!();
	expect(hoisted.notices).toEqual(["追加できる Base のファイルが見つかりません"]);
});

it("グループを、見ているグループの中に作り、同名なら作らない", () => {
	const s = setup();
	s.add([1]);
	s.actions.get(NEW_GROUP)!();
	expect(hoisted.nameModals[0].destination).toBe("Work");

	hoisted.nameModals[0].onSubmit("Fresh");
	expect(s.work.items).toContainEqual(expect.objectContaining({ type: "group", title: "Fresh" }));
	expect(s.changed).toHaveBeenCalledOnce();
	expect(hoisted.notices.at(-1)).toBe("グループ「Fresh」を作成しました");

	hoisted.nameModals[0].onSubmit("inner");
	expect(s.changed).toHaveBeenCalledOnce();
	expect(hoisted.notices.at(-1)).toBe("グループ「inner」はすでにあります");
});

it("グループ内のファイルのパスを、入れ子の中も含めてコピーする", () => {
	const s = setup();
	s.inner.items!.push({ type: "file", path: "deep.md" });
	s.add([1]);
	s.actions.get(COPY_PATHS)!();
	expect(hoisted.copied).toEqual([["w.md", "deep.md"]]);
});
