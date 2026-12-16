import { describe, expect, it, vi } from "vitest";
import type MyPalettePlugin from "src/main";
import type {
	ModeEntryResult,
	PaletteResult,
	PropertyPage,
	PropertyResult,
	PropertyValueResult,
} from "src/core/results";
import { applyPropertyPageEdit, startPropertyEdit } from "src/features/properties/propertyPageEdit";
import {
	PaletteSurfaceController,
	type PaletteSurfaceHost,
} from "src/features/palette/PaletteSurfaceController";
import type {
	PaletteNavigationFrame,
	PaletteRoute,
	PaletteSearchSession,
} from "src/features/palette/PaletteSearchSession";

vi.mock("obsidian", async () => ({
	...(await import("src/ui/testing/obsidianDom")),
	TFile: class {},
}));
vi.mock("src/features/properties/propertyPageEdit", () => ({
	startPropertyEdit: vi.fn(),
	applyPropertyPageEdit: vi.fn(),
}));

function fixture(route: PaletteRoute = { kind: "home" }) {
	const current = { route, mode: "file" };
	const session = {
		current,
		enterMode: vi.fn((modeId: string) => {
			current.route = { kind: "mode", modeId } as PaletteRoute;
		}),
		enterPage: vi.fn(),
		returnFromPage: vi.fn<() => PaletteNavigationFrame | undefined>(),
		returnToHome: vi.fn(() => {
			current.route = { kind: "home" };
		}),
		setIgnoredScope: vi.fn(),
	};
	const host = {
		setInput: vi.fn(),
		clearResults: vi.fn(),
		refresh: vi.fn(),
		focusInput: vi.fn(),
		currentView: vi.fn(() => ({ activeIndex: 3, scrollTop: 120 })),
		selectedId: vi.fn(() => "selected"),
		restoreView: vi.fn(),
		showMessage: vi.fn(),
		addSwitch: vi.fn(),
		updatePlaceholder: vi.fn(),
		setModeChip: vi.fn(),
		setAttribute: vi.fn(),
	} satisfies PaletteSurfaceHost;
	const plugin = {
		formatSearchHistoryInput: vi.fn(() => "/tag foo"),
	} as unknown as MyPalettePlugin;
	const controller = new PaletteSurfaceController(
		plugin,
		session as unknown as PaletteSearchSession,
		host,
		{ modeEntries: true },
	);
	return { controller, session, host };
}

const modeEntry: ModeEntryResult = {
	id: "mode:tags",
	mode: "mode-entry",
	modeId: "tags",
	alias: "tag",
	primary: "Tags",
	secondary: "",
	icon: "tag",
};

describe("handleInPalette", () => {
	it("モードの項目は、一覧を空にしてからそのモードへ入ります", () => {
		const f = fixture();
		expect(f.controller.handleInPalette(modeEntry, "primary")).toBe(true);
		expect(f.session.enterMode).toHaveBeenCalledWith("tags");
		expect(f.host.clearResults).toHaveBeenCalled();
		expect(f.host.setInput).toHaveBeenCalledWith("");
	});

	it("使えないモードの項目は、パレットの中で扱うが入りません", () => {
		const f = fixture();
		expect(f.controller.handleInPalette({ ...modeEntry, unavailable: true }, "primary")).toBe(
			true,
		);
		expect(f.session.enterMode).not.toHaveBeenCalled();
	});

	it("コミットは主な操作でだけページとして開き、ほかの操作は外枠に任せます", () => {
		const f = fixture();
		const commit = { id: "c1", mode: "git", kind: "commit" } as PaletteResult;
		expect(f.controller.handleInPalette(commit, "alternate")).toBe(false);
		expect(f.controller.handleInPalette(commit, "primary")).toBe(true);
		expect(f.session.enterPage).toHaveBeenCalledWith(
			{ kind: "git-commit", commit },
			{ activeIndex: 3, scrollTop: 120, id: "c1" },
			"",
		);
	});

	it("ファイルは外枠が開きます", () => {
		const f = fixture();
		const file = { id: "a.md", mode: "file" } as PaletteResult;
		expect(f.controller.handleInPalette(file, "primary")).toBe(false);
	});

	it("検索履歴は Home に戻り、除外ファイルの範囲もそろえて入力に戻します", () => {
		const f = fixture({ kind: "mode", modeId: "tags" });
		const history = {
			id: "h",
			mode: "search-history",
			includeIgnored: true,
		} as PaletteResult;
		expect(f.controller.handleInPalette(history, "alternate")).toBe(true);
		expect(f.session.returnToHome).toHaveBeenCalled();
		expect(f.session.setIgnoredScope).toHaveBeenCalledWith(true);
		expect(f.host.setInput).toHaveBeenCalledWith("/tag foo");
	});
});

describe("goBack", () => {
	it("開いているページがあれば、その前の入力と一覧の位置に戻ります", () => {
		const f = fixture({ kind: "mode", modeId: "git" });
		const view = { activeIndex: 5, scrollTop: 40, id: "c1" };
		f.session.returnFromPage.mockReturnValue({
			route: { kind: "mode", modeId: "git" },
			input: "fix",
			view,
		});
		expect(f.controller.goBack()).toBe(true);
		expect(f.host.restoreView).toHaveBeenCalledWith(view, expect.any(Function));
		expect(f.host.setInput).toHaveBeenCalledWith("fix");
		expect(f.session.returnToHome).not.toHaveBeenCalled();
	});

	it("モードからは Home に戻り、離れたときの一覧の位置を復元します", () => {
		const f = fixture();
		f.controller.observeRoute({ kind: "home" });
		f.session.current.route = { kind: "mode", modeId: "tags" };
		f.controller.observeRoute(f.session.current.route);
		expect(f.controller.goBack()).toBe(true);
		expect(f.session.returnToHome).toHaveBeenCalled();
		expect(f.host.restoreView).toHaveBeenCalledWith(
			{ activeIndex: 3, scrollTop: 120, id: "selected" },
			expect.any(Function),
		);
		expect(f.host.setInput).toHaveBeenCalledWith("");
	});

	it("Home では戻る先がないので false を返します", () => {
		const f = fixture();
		expect(f.controller.goBack()).toBe(false);
		expect(f.host.setInput).not.toHaveBeenCalled();
	});
});

describe("プロパティの編集", () => {
	const page: PropertyPage = {
		kind: "property-value",
		key: "due",
		valueKind: "date",
		targetPaths: ["note.md"],
	};
	const keyRow = { id: "property:due", mode: "property", kind: "date" } as PropertyResult;
	const valueRow = {
		id: "property-page:due:input",
		mode: "property",
		kind: "value",
		key: "due",
		edit: { type: "set", value: "2026-01-02" },
	} as PropertyValueResult;

	it("キーの行では、そのキーのページへ最初の入力を入れて入ります", async () => {
		vi.mocked(startPropertyEdit).mockResolvedValueOnce({
			type: "page",
			page,
			input: "2026-01-01",
		});
		const f = fixture({ kind: "mode", modeId: "properties" });
		expect(f.controller.handleInPalette(keyRow, "primary")).toBe(true);
		await vi.waitFor(() =>
			expect(f.session.enterPage).toHaveBeenCalledWith(
				page,
				{ activeIndex: 3, scrollTop: 120, id: "property:due" },
				"2026-01-01",
			),
		);
		expect(f.host.setInput).toHaveBeenCalledWith("2026-01-01");
	});

	it("ページの行では、書き込んでもページにとどまります", async () => {
		vi.mocked(applyPropertyPageEdit).mockResolvedValueOnce({ type: "stay" });
		const f = fixture({ kind: "mode", modeId: "properties", page });
		expect(f.controller.handleInPalette(valueRow, "primary")).toBe(true);
		await vi.waitFor(() =>
			expect(applyPropertyPageEdit).toHaveBeenCalledWith(
				expect.anything(),
				page,
				valueRow.edit,
			),
		);
		expect(f.session.enterPage).not.toHaveBeenCalled();
		expect(f.session.returnFromPage).not.toHaveBeenCalled();
	});

	it("戻る指示では、1つ前の一覧へ戻ります", async () => {
		vi.mocked(applyPropertyPageEdit).mockResolvedValueOnce({ type: "back" });
		const f = fixture({ kind: "mode", modeId: "properties", page });
		f.controller.handleInPalette(valueRow, "primary");
		await vi.waitFor(() => expect(f.session.returnFromPage).toHaveBeenCalled());
	});

	it("主な操作でなければ、何もしないがパレットの中で扱います", () => {
		const f = fixture({ kind: "mode", modeId: "properties" });
		vi.mocked(startPropertyEdit).mockClear();
		expect(f.controller.handleInPalette(keyRow, "alternate")).toBe(true);
		expect(startPropertyEdit).not.toHaveBeenCalled();
	});
});
