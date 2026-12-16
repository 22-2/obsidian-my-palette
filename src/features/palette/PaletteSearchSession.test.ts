import { describe, expect, it, vi } from "vitest";
import type MyPalettePlugin from "src/main";
import { DEFAULT_SETTINGS } from "src/core/settingsModel";
import { IntegrationAvailability } from "src/app/integrationAvailability";
import {
	PaletteSearchSession,
	palettePlaceholder,
	paletteRouteChrome,
	paletteSectionOf,
	paletteDigitRows,
} from "src/features/palette/PaletteSearchSession";
import type { BookmarkResult, FileResult, GitCommitResult } from "src/core/results";

async function host() {
	const settings = structuredClone(DEFAULT_SETTINGS);
	const integrationAvailability = new IntegrationAvailability(
		() => settings,
		async () => ({ ok: false, message: "Not configured" }),
		() => false,
	);
	await integrationAvailability.refresh();
	const file: FileResult = {
		id: "file:Example.md",
		mode: "file",
		primary: "Example",
		secondary: "Example.md",
		icon: "file",
		vaultPath: "Example.md",
	};
	const recordSearch = vi.fn();
	const plugin = {
		settings,
		integrationAvailability,
		providers: { file: { search: async () => [file] } },
		recordSearch,
	} as unknown as MyPalettePlugin;
	return { plugin, file, recordSearch };
}

it("保存した検索を、現在のエイリアスや監査の既定値に関わらず読み直す", async () => {
	const { plugin } = await host();
	const search = vi.fn().mockResolvedValue([]);
	plugin.providers.audit = { search };
	const session = new PaletteSearchSession(plugin);
	await session.search("a draft");
	session.setIgnoredScope(true);
	await session.search();
	const saved = session.captureSavedSearch();
	expect(saved).toMatchObject({
		modeId: "audit",
		query: "draft",
		includeIgnored: true,
		auditKind: "orphaned-files",
	});
	session.returnToHome();
	plugin.settings.modes.audit.alias = "vault-audit";
	plugin.settings.audit.kind = "empty-folders";
	expect(session.activateSavedSearch(saved!)).toBeUndefined();
	await session.search();
	expect(search).toHaveBeenLastCalledWith(
		expect.objectContaining({
			mode: "audit",
			query: "draft",
			includeIgnored: true,
			auditKind: "orphaned-files",
		}),
	);
	expect(plugin.settings.audit.kind).toBe("empty-folders");
	session.dispose();
});

describe("ホームセクション", () => {
	it("ピンと最近開いたモード・ファイルを同じ一覧に並べる", async () => {
		const { plugin } = await host();
		const record = vi.fn();
		plugin.homeItems = {
			pinned: ["mode:tags"],
			recents: ["file:Example.md", "mode:plugins"],
			record,
		} as unknown as MyPalettePlugin["homeItems"];
		const session = new PaletteSearchSession(plugin, { modeEntries: true });
		expect((await session.search()).slice(0, 3).map((result) => result.id)).toEqual([
			"mode:tags",
			"file:Example.md",
			"mode:plugins",
		]);
		session.enterMode("plugins");
		expect(record).toHaveBeenCalledWith("mode:plugins");
		session.returnToHome();
		await session.search("t ");
		expect(record).toHaveBeenCalledWith("mode:tabs");
		session.dispose();
	});
	it("すべてのモードとファイルを表示し、モードを絞り込める", async () => {
		const { plugin, file } = await host();
		const session = new PaletteSearchSession(plugin, { modeEntries: true });
		const ids = (results: Awaited<ReturnType<typeof session.search>>) =>
			results.filter((result) => result.mode === "mode-entry").map((result) => result.modeId);
		const results = await session.search();
		expect(ids(results)).toContain("notes");
		expect(ids(results)).toContain("plugins");
		expect(ids(results)).not.toContain("other");
		expect(results).toContain(file);
		expect(session.current.hasModeEntries).toBe(true);
		expect(ids(await session.search("plugins"))).toEqual(["plugins"]);
		session.returnToHome();
		expect(session.input).toBe("");
		expect(ids(await session.search("plugins"))).toEqual(["plugins"]);
		session.dispose();
	});

	it("未準備の連携は表示し、無効な連携は表示しない", async () => {
		const { plugin } = await host();
		const session = new PaletteSearchSession(plugin, { modeEntries: true });
		session.enterMode("other");
		const results = await session.search();
		expect(results.find((result) => result.id === "mode:everything")).toMatchObject({
			unavailable: true,
		});
		expect(results.find((result) => result.id === "mode:smart")).toMatchObject({
			unavailable: true,
		});
		plugin.settings.integrations.everything.enabled = false;
		expect((await session.search()).some((result) => result.id === "mode:everything")).toBe(
			false,
		);
		session.returnToHome();
		expect(
			(await session.search("sc")).find((result) => result.id === "mode:smart"),
		).toMatchObject({ unavailable: true });
		await session.search("sc query");
		expect(session.current.route.kind).toBe("home");
		session.dispose();
	});

	it("残りのモードが無効ならその他を表示しない", async () => {
		const { plugin } = await host();
		for (const [id, mode] of Object.entries(plugin.settings.modes))
			if (!["notes", "commands", "bookmarks", "tags"].includes(id)) mode.enabled = false;
		const session = new PaletteSearchSession(plugin, { modeEntries: true });
		expect((await session.search()).some((result) => result.id === "mode:other")).toBe(false);
		session.dispose();
	});
	it("すべてのモードが無効になっている場合に、設定セクションなしでファイルのみをリストします。", async () => {
		const { plugin, file } = await host();
		for (const mode of Object.values(plugin.settings.modes)) mode.enabled = false;
		const session = new PaletteSearchSession(plugin, { modeEntries: true });
		expect(await session.search("settings")).toEqual([file]);
		expect(session.current.hasModeEntries).toBe(false);
		expect(paletteSectionOf(session.current, file)).toBeUndefined();
		session.dispose();
	});
});

describe("PaletteSearchSession 検索ライフサイクル", () => {
	it("一覧の階層を進み、検索語と選択位置を保って戻る", async () => {
		const { plugin, recordSearch } = await host();
		const search = vi.fn().mockResolvedValue([]);
		plugin.providers.git = { search };
		const commit: GitCommitResult = {
			id: "git:abc",
			mode: "git",
			kind: "commit",
			hash: "abc",
			parents: [],
			primary: "更新",
			secondary: "",
			icon: "git-commit-horizontal",
		};
		const session = new PaletteSearchSession(plugin);
		session.enterMode("git");
		await session.search("更新");
		session.enterPage(
			{ kind: "git-commit", commit },
			{ activeIndex: 3, scrollTop: 120, id: commit.id },
		);
		await session.search("メモ");
		expect(search).toHaveBeenLastCalledWith(
			expect.objectContaining({ gitCommit: commit, query: "メモ" }),
		);
		session.commitCurrentSearch();
		expect(recordSearch).not.toHaveBeenCalled();
		const previous = session.returnFromPage();
		expect(previous?.view).toEqual({ activeIndex: 3, scrollTop: 120, id: commit.id });
		expect(session.input).toBe("更新");
		await session.search();
		expect(search).toHaveBeenLastCalledWith(
			expect.objectContaining({ gitCommit: undefined, query: "更新" }),
		);
		expect(session.returnFromPage()).toBeUndefined();
		session.dispose();
	});

	it("プロバイダーが変化を知らせたら、古い行を残したまま検索し直す", async () => {
		const { plugin } = await host();
		const listeners = new Set<() => void>();
		const first = { id: "git:a", mode: "git", primary: "古い" };
		const second = { id: "git:b", mode: "git", primary: "新しい" };
		const search = vi.fn().mockResolvedValueOnce([first]).mockResolvedValueOnce([second]);
		plugin.providers.git = {
			search,
			subscribe: (listener: () => void) => {
				listeners.add(listener);
				return () => listeners.delete(listener);
			},
		};
		const states: unknown[][] = [];
		const session = new PaletteSearchSession(plugin, {
			onStateChange: (state) => states.push(state.results),
		});
		session.enterMode("git");
		await session.search("");
		expect(listeners.size).toBe(1);
		states.length = 0;

		for (const listener of listeners) listener();
		await vi.waitFor(() => expect(session.current.results).toEqual([second]));
		expect(states[0]).toEqual([first]);
		session.dispose();
		expect(listeners.size).toBe(0);
	});
	it("ブックマークのグループへ入り、位置のパスをプロバイダーに渡して戻る", async () => {
		const { plugin, recordSearch } = await host();
		const search = vi.fn().mockResolvedValue([]);
		plugin.providers.bookmark = { search };
		const session = new PaletteSearchSession(plugin);
		session.enterMode("bookmarks");
		await session.search("memo");
		session.enterPage(
			{ kind: "bookmark-group", path: [1, 0], titles: ["Work", "Inner"] },
			{ activeIndex: 2, scrollTop: 40, id: "bookmark:group:1.0" },
		);
		await session.search("bee");
		expect(search).toHaveBeenLastCalledWith(
			expect.objectContaining({ bookmarkGroup: [1, 0], gitCommit: undefined, query: "bee" }),
		);
		expect(session.getSearchHistoryContext().category).toBe("bookmark");
		session.commitCurrentSearch();
		expect(recordSearch).not.toHaveBeenCalled();
		expect(session.returnFromPage()?.input).toBe("memo");
		await session.search();
		expect(search).toHaveBeenLastCalledWith(
			expect.objectContaining({ bookmarkGroup: undefined, query: "memo" }),
		);
		session.dispose();
	});

	it("leavePages は階層をすべて抜け、入力を残したまま最上位の一覧へ戻す", async () => {
		const { plugin } = await host();
		const search = vi.fn().mockResolvedValue([]);
		plugin.providers.bookmark = { search };
		const session = new PaletteSearchSession(plugin);
		session.enterMode("bookmarks");
		const view = { activeIndex: 0, scrollTop: 0 };
		session.enterPage({ kind: "bookmark-group", path: [1], titles: ["Work"] }, view);
		session.enterPage(
			{ kind: "bookmark-group", path: [1, 0], titles: ["Work", "Inner"] },
			view,
		);
		await session.search("bee");
		session.leavePages();
		expect(session.current.route).toEqual({ kind: "mode", modeId: "bookmarks" });
		expect(session.navigationFrames).toHaveLength(0);
		expect(session.returnFromPage()).toBeUndefined();
		await session.search();
		expect(search).toHaveBeenLastCalledWith(
			expect.objectContaining({ bookmarkGroup: undefined, query: "bee" }),
		);
		session.dispose();
	});

	it("エイリアスからモードに入り、接頭辞付きの入力を記憶し、履歴を一度コミットします", async () => {
		const { plugin, recordSearch } = await host();
		plugin.providers.command = { search: vi.fn().mockResolvedValue([]) };
		const session = new PaletteSearchSession(plugin, { modeEntries: true });
		await session.search("> build");
		expect(session.current.mode).toBe("command");
		expect(session.input).toBe("build");
		expect(session.prefixedInput).toBe("> build");
		expect(session.getRecordableSearch()?.category).toBe("command");
		session.commitCurrentSearch();
		session.commitCurrentSearch();
		expect(recordSearch).toHaveBeenCalledTimes(1);
		session.returnToHome();
		expect(session.input).toBe("");
		session.dispose();
	});

	it("復元した検索は一覧を操作するまで履歴に記録しない", async () => {
		const { plugin, recordSearch } = await host();
		const session = new PaletteSearchSession(plugin);
		await session.search("restored");
		expect(recordSearch).not.toHaveBeenCalled();
		session.commitCurrentSearch();
		expect(recordSearch).toHaveBeenCalledTimes(1);
		session.dispose();
	});

	it("無視されたスコープ、ソース ファイル、およびルート クエリをプロバイダーに渡します", async () => {
		const { plugin } = await host();
		const search = vi.fn().mockResolvedValue([]);
		plugin.providers.command = { search };
		const sourceFile = { path: "source.md" } as never;
		const session = new PaletteSearchSession(plugin, { sourceFile, includeIgnored: true });
		session.enterMode("commands");
		session.setIgnoredScope(true);
		await session.search("needle");
		expect(search).toHaveBeenCalledWith(
			expect.objectContaining({ query: "needle", sourceFile, includeIgnored: false }),
		);
		expect(session.getSearchHistoryContext("needle").category).toBe("command");
		session.dispose();
	});

	it("更新中に古い行を保持し、古いプロバイダーの結果を削除します", async () => {
		const { plugin, file } = await host();
		let finish!: (rows: FileResult[]) => void;
		plugin.providers.file = {
			search: vi
				.fn()
				.mockImplementationOnce(async () => [file])
				.mockImplementationOnce(
					() =>
						new Promise((resolve) => {
							finish = resolve;
						}),
				),
		};
		const session = new PaletteSearchSession(plugin);
		await session.search("first");
		const refresh = session.search("first", { keepResults: true });
		expect(session.current.results).toContain(file);
		session.dispose();
		finish([file]);
		expect(await refresh).toEqual([]);
	});

	it("プロバイダーの障害を報告し、すべてが利用不可であることをマークします", async () => {
		const { plugin } = await host();
		const failure = new Error("offline");
		plugin.settings.everything.debounceMs = 0;
		plugin.providers.everything = { search: vi.fn().mockRejectedValue(failure) };
		const session = new PaletteSearchSession(plugin);
		session.enterMode("everything");
		await session.search("query");
		expect(session.current.error).toBe("offline");
		expect(session.current.results).toEqual([]);
		expect(plugin.integrationAvailability.current.everything).toBe(false);
		session.dispose();
	});

	it("検索の開始からプロバイダーが応答するまでレポートを読み込みます", async () => {
		const { plugin, file } = await host();
		let answer!: (results: FileResult[]) => void;
		plugin.providers.file = {
			search: () => new Promise<FileResult[]>((resolve) => (answer = resolve)),
		};
		const session = new PaletteSearchSession(plugin);
		const pending = session.search("needle");
		expect(session.current.loading).toBe(true);
		answer([file]);
		await pending;
		expect(session.current.loading).toBe(false);
		session.dispose();
	});

	it("プロバイダーが失敗したときに読み込みをクリアします", async () => {
		const { plugin } = await host();
		plugin.providers.file = { search: vi.fn().mockRejectedValue(new Error("offline")) };
		const session = new PaletteSearchSession(plugin);
		await session.search("needle");
		expect(session.current.error).toBe("offline");
		expect(session.current.loading).toBe(false);
		session.dispose();
	});

	it("空白入力の場合はレコードを返さず、破棄後は検索しません。", async () => {
		const { plugin } = await host();
		const session = new PaletteSearchSession(plugin);
		expect(session.getRecordableSearch("  ")).toBeUndefined();
		session.dispose();
		expect(await session.search("after close")).toEqual([]);
	});

	it("ソースが変更された場合にのみソース依存モードを更新します。", async () => {
		const { plugin } = await host();
		const search = vi.fn().mockResolvedValue([]);
		plugin.providers.link = { search };
		const firstFile = { path: "one.md" } as never;
		const session = new PaletteSearchSession(plugin, {
			fixedMode: "link",
			sourceFile: firstFile,
		});
		session.setSourceFile(firstFile);
		session.setSourceFile({ path: "two.md" } as never);
		await vi.waitFor(() => expect(search).toHaveBeenCalledTimes(1));
		expect(search.mock.calls[0]?.[0]).toMatchObject({
			mode: "link",
			sourceFile: { path: "two.md" },
		});
		session.dispose();
	});
});

describe("パレットルートのプレゼンテーション", () => {
	it("モードチップとモード固有のプレースホルダーを使用します", () => {
		expect(
			paletteRouteChrome(
				{ route: { kind: "mode", modeId: "commands" }, mode: "command" },
				">",
				false,
			),
		).toEqual({
			placeholder: "コマンドを検索",
			chip: { icon: "square-terminal", label: ">", title: "コマンド" },
		});
		expect(palettePlaceholder("link")).toBe("アクティブなファイルのリンクを検索");
		expect(palettePlaceholder("backlink")).toBe("アクティブなファイルへの被リンクを検索");
		expect(palettePlaceholder("bookmark")).toBe("ブックマークを検索");
		expect(palettePlaceholder("smart")).toBe("Smart Connections を検索");
		expect(palettePlaceholder("tab")).toBe("開いているタブを検索");
		expect(palettePlaceholder("plugin")).toBe("インストール済みのプラグインを検索");
		expect(palettePlaceholder("snippet")).toBe("CSS スニペットを検索");
		expect(palettePlaceholder("property")).toBe("アクティブなノートのプロパティを検索");
		expect(palettePlaceholder("file")).toBe("ファイルを検索");
	});

	it("ブックマークのグループに入ると、グループ名を案内とチップに出す", () => {
		expect(
			paletteRouteChrome(
				{
					route: {
						kind: "mode",
						modeId: "bookmarks",
						page: { kind: "bookmark-group", path: [1, 0], titles: ["Work", "Inner"] },
					},
					mode: "bookmark",
				},
				"bk",
				false,
			),
		).toEqual({
			placeholder: "「Work › Inner」の中を検索",
			chip: { icon: "bookmark", label: "bk › Inner", title: "ブックマーク › Work › Inner" },
		});
	});

	it("混合ホームリストにはセクション見出しを表示しない", () => {
		const file: FileResult = {
			id: "file:x",
			mode: "file",
			primary: "x",
			secondary: "x",
			icon: "file",
			vaultPath: "x.md",
		};
		const mode = {
			id: "mode:notes",
			mode: "mode-entry",
			modeId: "notes",
			alias: "n",
			primary: "Notes",
			secondary: "Obsidian",
			icon: "files",
		} as const;
		const state = { route: { kind: "home" as const }, hasModeEntries: true };
		expect(paletteSectionOf(state, mode)).toBeUndefined();
		expect(paletteSectionOf(state, file)).toBeUndefined();
		expect(paletteSectionOf({ ...state, hasModeEntries: false }, file)).toBeUndefined();
		expect(paletteSectionOf(undefined, file)).toBeUndefined();
		expect(
			paletteSectionOf(
				{ route: { kind: "mode", modeId: "notes" }, hasModeEntries: true },
				file,
			),
		).toBeUndefined();
		expect(
			paletteRouteChrome({ route: { kind: "home" }, mode: "file" }, undefined, true),
		).toEqual({ placeholder: "ファイルを検索、またはモードを選択" });
	});
});

describe("paletteDigitRows", () => {
	const note = (name: string): FileResult => ({
		id: `file:${name}.md`,
		mode: "file",
		primary: name,
		secondary: `${name}.md`,
		icon: "file",
		vaultPath: `${name}.md`,
	});
	const modeEntry = {
		id: "mode:notes",
		mode: "mode-entry",
		modeId: "notes",
		alias: "n",
		primary: "Notes",
		secondary: "Obsidian",
		icon: "files",
	} as const;

	it("Home では、モードを含む表示順に行番号を返す", () => {
		const items = [modeEntry, note("a"), note("b")];
		expect(paletteDigitRows({ kind: "home" }, items)).toEqual([0, 1, 2]);
	});

	it("モードの中では、先頭から順に行番号を返す", () => {
		const items = [modeEntry, note("a")];
		expect(paletteDigitRows({ kind: "mode", modeId: "notes" }, items)).toEqual([0, 1]);
	});
});

describe("ブックマークのピン留め", () => {
	const bookmark = (name: string, pinned: boolean): BookmarkResult => ({
		id: `bookmark:file:${name}`,
		mode: "bookmark",
		kind: "file",
		primary: name,
		secondary: name,
		icon: "bookmark",
		pinned,
	});

	it("ピン留めされた行を先頭に出す", async () => {
		const { plugin } = await host();
		plugin.providers.bookmark = {
			search: async () => [
				bookmark("a.md", false),
				bookmark("b.md", true),
				bookmark("c.md", false),
			],
		};
		const session = new PaletteSearchSession(plugin);
		session.enterMode("bookmarks");
		const results = await session.search();
		expect(results.map(({ primary }) => primary)).toEqual(["b.md", "a.md", "c.md"]);
		session.dispose();
	});
});

describe("ブックマークの開始位置", () => {
	async function bookmarkHost(options: {
		view: "flat" | "tree";
		resume: boolean;
		lastGroup: string[];
	}) {
		const saveSettings = vi.fn();
		const search = vi.fn().mockResolvedValue([]);
		const items = [
			{ type: "file", path: "a.md" },
			{
				type: "group",
				title: "Work",
				items: [{ type: "group", title: "Inner", items: [] }],
			},
		];
		const { plugin } = await host();
		plugin.settings.bookmark = {
			view: options.view,
			resumeGroup: options.resume,
			lastGroup: options.lastGroup,
		};
		Object.assign(plugin, {
			saveSettings,
			app: { internalPlugins: { getEnabledPluginById: () => ({ items }) } },
		});
		plugin.providers.bookmark = { search };
		return { plugin, saveSettings, search };
	}

	it("最後に見たグループが設定されていれば、モードに入った直後にそのグループへ入る", async () => {
		const { plugin, search } = await bookmarkHost({
			view: "tree",
			resume: true,
			lastGroup: ["Work", "Inner"],
		});
		const session = new PaletteSearchSession(plugin);
		session.enterMode("bookmarks");
		await session.search();
		expect(search).toHaveBeenLastCalledWith(expect.objectContaining({ bookmarkGroup: [1, 0] }));
		expect(session.current.route).toMatchObject({
			page: { kind: "bookmark-group", titles: ["Work", "Inner"] },
		});
		// Esc は、まず最上位へ戻る。
		expect(session.returnFromPage()?.route).toEqual({ kind: "mode", modeId: "bookmarks" });
		await session.search();
		expect(search).toHaveBeenLastCalledWith(
			expect.objectContaining({ bookmarkGroup: undefined }),
		);
		session.dispose();
	});

	it("入った直後に1回だけ行い、最上位へ戻ったあとの検索では入り直さない", async () => {
		const { plugin, search } = await bookmarkHost({
			view: "tree",
			resume: true,
			lastGroup: ["Work"],
		});
		const session = new PaletteSearchSession(plugin);
		session.enterMode("bookmarks");
		await session.search();
		session.returnFromPage();
		await session.search("q");
		expect(search).toHaveBeenLastCalledWith(
			expect.objectContaining({ bookmarkGroup: undefined, query: "q" }),
		);
		session.dispose();
	});

	it("エイリアスで直接入っても、入力を残したままグループへ入る", async () => {
		const { plugin, search } = await bookmarkHost({
			view: "tree",
			resume: true,
			lastGroup: ["Work"],
		});
		const session = new PaletteSearchSession(plugin, { modeEntries: true });
		await session.search("bk memo");
		expect(search).toHaveBeenLastCalledWith(
			expect.objectContaining({ bookmarkGroup: [1], query: "memo" }),
		);
		session.dispose();
	});

	it("覚えたグループが無くなっていれば、見つかった範囲の上のグループから始める", async () => {
		const { plugin, search } = await bookmarkHost({
			view: "tree",
			resume: true,
			lastGroup: ["Work", "Gone"],
		});
		const session = new PaletteSearchSession(plugin);
		session.enterMode("bookmarks");
		await session.search();
		expect(search).toHaveBeenLastCalledWith(expect.objectContaining({ bookmarkGroup: [1] }));
		session.dispose();
	});

	it("設定がオフ、またはフラットビューなら、最上位から始める", async () => {
		for (const options of [
			{ view: "tree" as const, resume: false, lastGroup: ["Work"] },
			{ view: "flat" as const, resume: true, lastGroup: ["Work"] },
			{ view: "tree" as const, resume: true, lastGroup: [] },
		]) {
			const { plugin, search, saveSettings } = await bookmarkHost(options);
			const session = new PaletteSearchSession(plugin);
			session.enterMode("bookmarks");
			await session.search();
			expect(search).toHaveBeenLastCalledWith(
				expect.objectContaining({ bookmarkGroup: undefined }),
			);
			expect(saveSettings).not.toHaveBeenCalled();
			session.dispose();
		}
	});

	it("見ているグループを覚えて保存し、同じ場所では保存し直さない", async () => {
		const { plugin, saveSettings } = await bookmarkHost({
			view: "tree",
			resume: true,
			lastGroup: [],
		});
		const session = new PaletteSearchSession(plugin);
		session.enterMode("bookmarks");
		await session.search();
		expect(saveSettings).not.toHaveBeenCalled();

		session.enterPage(
			{ kind: "bookmark-group", path: [1], titles: ["Work"] },
			{ activeIndex: 0, scrollTop: 0 },
		);
		await session.search();
		expect(plugin.settings.bookmark.lastGroup).toEqual(["Work"]);
		expect(saveSettings).toHaveBeenCalledOnce();
		await session.search("again");
		expect(saveSettings).toHaveBeenCalledOnce();

		session.returnFromPage();
		await session.search();
		expect(plugin.settings.bookmark.lastGroup).toEqual([]);
		expect(saveSettings).toHaveBeenCalledTimes(2);
		session.dispose();
	});

	it("設定がオフなら、見ているグループを覚えない", async () => {
		const { plugin, saveSettings } = await bookmarkHost({
			view: "tree",
			resume: false,
			lastGroup: [],
		});
		const session = new PaletteSearchSession(plugin);
		session.enterMode("bookmarks");
		session.enterPage(
			{ kind: "bookmark-group", path: [1], titles: ["Work"] },
			{ activeIndex: 0, scrollTop: 0 },
		);
		await session.search();
		expect(plugin.settings.bookmark.lastGroup).toEqual([]);
		expect(saveSettings).not.toHaveBeenCalled();
		session.dispose();
	});
});

describe("Everything の並べ替え", () => {
	it("手元で並べ直さず、選んだ並べ替えを付けて検索をやり直す", async () => {
		const { plugin } = await host();
		plugin.settings.everything.debounceMs = 0;
		const search = vi.fn().mockResolvedValue([]);
		plugin.providers.everything = { search };
		const session = new PaletteSearchSession(plugin);
		session.enterMode("everything", "report");
		await session.search();
		expect(search).toHaveBeenLastCalledWith(expect.objectContaining({ sorting: undefined }));
		session.setSorting({ key: "modified", desc: true });
		await vi.waitFor(() =>
			expect(search).toHaveBeenLastCalledWith(
				expect.objectContaining({
					query: "report",
					sorting: { key: "modified", desc: true },
				}),
			),
		);
		expect(session.getSorting()).toEqual({ key: "modified", desc: true });
		session.dispose();
	});
});
