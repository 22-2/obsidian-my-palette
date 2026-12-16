import type { TFile } from "obsidian";
import { beforeEach, describe, expect, it, vi } from "vitest";
import type MyPalettePlugin from "src/main";
import type { PropertyPage, PropertyResult } from "src/core/results";
import { applyPropertyPageEdit, startPropertyEdit } from "src/features/properties/propertyPageEdit";

const notices = vi.hoisted(() => [] as string[]);
const applyTagChangesMock = vi.hoisted(() => vi.fn());

vi.mock("obsidian", async () => ({
	...(await import("src/ui/testing/obsidianDom")),
	Notice: class {
		constructor(message: string) {
			notices.push(message);
		}
	},
}));
vi.mock("src/features/tags/insertTags", () => ({
	applyTagChanges: applyTagChangesMock,
	tagChoicesFor: vi.fn(() => []),
}));

const file = { path: "note.md", basename: "note" } as unknown as TFile;
const second = { path: "second.md", basename: "second" } as unknown as TFile;

function fixture(frontmatters: Record<string, Record<string, unknown>>) {
	const written: Record<string, Record<string, unknown>> = {
		"note.md": { ...frontmatters["note.md"] },
		"second.md": { ...frontmatters["second.md"] },
	};
	const app = {
		vault: {
			getFileByPath: (path: string) =>
				path === "note.md" ? file : path === "second.md" ? second : null,
		},
		metadataCache: {
			getFileCache: (target: TFile) => ({ frontmatter: frontmatters[target.path] }),
		},
		fileManager: {
			processFrontMatter: async (
				target: TFile,
				fn: (frontmatter: Record<string, unknown>) => void,
			) => fn(written[target.path]),
		},
	};
	const recentTagStore = { getIds: () => [], record: vi.fn() };
	return { plugin: { app, recentTagStore } as unknown as MyPalettePlugin, written };
}

function row(overrides: Partial<PropertyResult>): PropertyResult {
	return {
		id: "property:x",
		mode: "property",
		primary: "x",
		secondary: "",
		icon: "square-check",
		key: "x",
		kind: "checkbox",
		section: "このノート",
		inNote: true,
		sourcePath: "note.md",
		...overrides,
	};
}

beforeEach(() => {
	notices.length = 0;
	applyTagChangesMock.mockReset();
});

describe("キーの行から始める編集", () => {
	it("タグとリストは、そのキーのページへ入ります", async () => {
		const { plugin } = fixture({ "note.md": {} });
		expect(await startPropertyEdit(plugin, row({ key: "tags", kind: "tags" }))).toEqual({
			type: "page",
			page: {
				kind: "property-value",
				key: "tags",
				valueKind: "tags",
				targetPaths: ["note.md"],
			},
		});
		const many = { sourcePaths: ["note.md", "second.md"] };
		expect(
			await startPropertyEdit(plugin, row({ key: "topic", kind: "list", ...many })),
		).toEqual({
			type: "page",
			page: {
				kind: "property-value",
				key: "topic",
				valueKind: "list",
				targetPaths: ["note.md", "second.md"],
			},
		});
	});

	it("1つの値のページは、今の値を入力に入れて始めます", async () => {
		const { plugin } = fixture({ "note.md": { due: "2026-01-02", count: 3 } });
		expect(await startPropertyEdit(plugin, row({ key: "due", kind: "date" }))).toMatchObject({
			type: "page",
			input: "2026-01-02",
		});
		expect(
			await startPropertyEdit(plugin, row({ key: "count", kind: "number" })),
		).toMatchObject({ type: "page", input: "3" });
		expect(await startPropertyEdit(plugin, row({ key: "gone", kind: "text" }))).toMatchObject({
			type: "page",
			input: "",
		});
	});

	it("チェックボックスはページを開かず、その場で切り替えます", async () => {
		const { plugin, written } = fixture({ "note.md": { done: true } });
		expect(await startPropertyEdit(plugin, row({ key: "done" }))).toEqual({ type: "stay" });
		expect(written["note.md"].done).toBe(false);
	});

	it("新しいキーは、種類を選ぶページへ入ります", async () => {
		const { plugin } = fixture({ "note.md": {} });
		expect(await startPropertyEdit(plugin, row({ key: "due", kind: "new" }))).toEqual({
			type: "page",
			page: { kind: "property-new", key: "due", targetPaths: ["note.md"] },
		});
	});

	it("複数のノートの1つの値と、ソースモードで編集する値は、知らせてとどまります", async () => {
		const { plugin } = fixture({ "note.md": {}, "second.md": {} });
		const many = { sourcePaths: ["note.md", "second.md"] };
		expect(await startPropertyEdit(plugin, row({ key: "due", kind: "date", ...many }))).toEqual(
			{ type: "stay" },
		);
		expect(await startPropertyEdit(plugin, row({ kind: "unsupported" }))).toEqual({
			type: "stay",
		});
		expect(notices).toHaveLength(2);
	});

	it("ノートが消えていれば、知らせてとどまります", async () => {
		const { plugin } = fixture({});
		expect(await startPropertyEdit(plugin, row({ sourcePath: "gone.md" }))).toEqual({
			type: "stay",
		});
		expect(notices).toHaveLength(1);
	});
});

describe("ページの行での書き込み", () => {
	const listPage = (targetPaths: readonly string[]): PropertyPage => ({
		kind: "property-value",
		key: "topic",
		valueKind: "list",
		targetPaths,
	});

	it("1つの値を書き込み、ページにとどまります", async () => {
		const { plugin, written } = fixture({ "note.md": { count: 1 } });
		const page: PropertyPage = {
			kind: "property-value",
			key: "count",
			valueKind: "number",
			targetPaths: ["note.md"],
		};
		expect(await applyPropertyPageEdit(plugin, page, { type: "set", value: 5 })).toEqual({
			type: "stay",
		});
		expect(written["note.md"].count).toBe(5);
	});

	it("リストの値を付け外しし、ページにとどまります", async () => {
		const { plugin, written } = fixture({ "note.md": { topic: ["a"] } });
		const page = listPage(["note.md"]);
		await applyPropertyPageEdit(plugin, page, { type: "add", value: "b" });
		expect(written["note.md"].topic).toEqual(["a", "b"]);
		await applyPropertyPageEdit(plugin, page, { type: "remove", value: "a" });
		expect(written["note.md"].topic).toEqual(["b"]);
	});

	it("複数のノートには、まだ持たないノートにだけ値を足します", async () => {
		const { plugin, written } = fixture({
			"note.md": { topic: ["a"] },
			"second.md": {},
		});
		await applyPropertyPageEdit(plugin, listPage(["note.md", "second.md"]), {
			type: "add",
			value: "a",
		});
		expect(written["note.md"].topic).toEqual(["a"]);
		expect(written["second.md"].topic).toEqual(["a"]);
	});

	it("タグはタグの書き込みに任せます", async () => {
		const { plugin } = fixture({ "note.md": {} });
		const page: PropertyPage = {
			kind: "property-value",
			key: "tags",
			valueKind: "tags",
			targetPaths: ["note.md"],
		};
		await applyPropertyPageEdit(plugin, page, { type: "remove", value: "x" });
		expect(applyTagChangesMock).toHaveBeenCalledWith(
			plugin.app,
			[file],
			{ add: [], remove: ["x"] },
			plugin.recentTagStore,
		);
	});

	it("新しいキーの種類を選ぶと、その値のページへ進みます", async () => {
		const { plugin } = fixture({ "note.md": {} });
		const page: PropertyPage = { kind: "property-new", key: "due", targetPaths: ["note.md"] };
		expect(await applyPropertyPageEdit(plugin, page, { type: "start", kind: "date" })).toEqual({
			type: "page",
			page: {
				kind: "property-value",
				key: "due",
				valueKind: "date",
				targetPaths: ["note.md"],
			},
		});
	});

	it("新しいチェックボックスは、書き込んでキーの一覧へ戻ります", async () => {
		const { plugin, written } = fixture({ "note.md": {} });
		const page: PropertyPage = { kind: "property-new", key: "done", targetPaths: ["note.md"] };
		expect(
			await applyPropertyPageEdit(plugin, page, { type: "start", kind: "checkbox" }),
		).toEqual({ type: "back" });
		expect(written["note.md"].done).toBe(true);
	});
});
