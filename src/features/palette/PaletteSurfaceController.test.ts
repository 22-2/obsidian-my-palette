import { describe, expect, it, vi } from "vitest";
import type MyPalettePlugin from "src/main";
import type { ModeEntryResult, PaletteResult } from "src/core/results";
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
