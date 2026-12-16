import type { App, Menu } from "obsidian";
import { beforeEach, describe, expect, it, vi } from "vitest";
import type MyPalettePlugin from "src/main";
import type { GitFileResult } from "src/core/results";
import {
	gitCopyOperations,
	populateGitFileMenu,
	populateGitVersionPaneMenu,
	registerGitProtocol,
} from "src/features/git/gitUi";
import { repositoryRoot } from "src/features/git/gitRepository";
import { openGitVersion } from "src/features/git/gitVersionOpening";
import { copyEntries } from "src/ui/copyOperations";
import { recordingMenu, SEPARATOR } from "src/ui/testing/recordingMenu";

const hoisted = vi.hoisted(() => ({ notices: [] as string[] }));

vi.mock("obsidian", () => ({
	Notice: class {
		constructor(message: string) {
			hoisted.notices.push(message);
		}
	},
}));
vi.mock("src/core/logger", () => ({ logger: { error: vi.fn() } }));
vi.mock("src/features/git/gitClient", async (importOriginal) => ({
	...(await importOriginal<typeof import("src/features/git/gitClient")>()),
	git: vi.fn(),
	readVersion: vi.fn(),
}));
vi.mock("src/features/git/gitVersionOpening", () => ({
	GIT_VERSION_VIEW: "my-palette-git-version",
	openGitVersion: vi.fn(),
}));
vi.mock("src/features/git/gitDiffOpening", () => ({ openGitDiff: vi.fn() }));
vi.mock("src/features/git/restoreGitFile", () => ({ restoreGitFile: vi.fn() }));
vi.mock("src/features/git/gitRepository", () => ({ repositoryRoot: vi.fn() }));
vi.mock("src/features/ignored-notes/ignoredPaths", () => ({
	getVaultRootPath: vi.fn(() => undefined),
}));

const { git, readVersion } = await import("src/features/git/gitClient");

const HASH = "a".repeat(40);
const PARENT = "b".repeat(40);

function file(path: string, status = "M", parents: string[] = [PARENT]): GitFileResult {
	return {
		id: `git-file:${HASH}:${path}`,
		mode: "git",
		kind: "file",
		root: "C:/vault",
		primary: path,
		secondary: path,
		icon: "file",
		commit: {
			id: `git:${HASH}`,
			mode: "git",
			kind: "commit",
			primary: "",
			secondary: "",
			icon: "git-commit-horizontal",
			hash: HASH,
			parents,
		},
		change: { status, path },
	};
}

const plugin = {
	app: { vault: { getName: () => "My Vault" } } as unknown as App,
} as MyPalettePlugin;
const written: string[] = [];

beforeEach(() => {
	hoisted.notices.length = 0;
	written.length = 0;
	vi.mocked(git).mockReset();
	vi.mocked(readVersion).mockReset();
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

/** コピーの操作を、名前で選んで実行する。 */
async function copyBy(title: string, targets: GitFileResult[]): Promise<void> {
	const entry = copyEntries(gitCopyOperations(plugin.app), targets).find(
		({ action }) => action.title === title,
	);
	if (!entry) throw new Error(`no entry: ${title}`);
	entry.run();
	await settle();
}

describe("変更ファイルのコピー", () => {
	it("Obsidianリンクは、1件ならそのリンクを、複数件なら改行でつないだリンクをコピーする", async () => {
		await copyBy("Obsidianリンクをコピー", [file("notes/a.md")]);
		expect(written).toEqual([
			`obsidian://my-palette-git?vault=My%20Vault&commit=${HASH}&file=notes%2Fa.md`,
		]);

		written.length = 0;
		await copyBy("Obsidianリンクをまとめてコピー", [file("a.md"), file("b.md"), file("c.md")]);
		const lines = written[0].split("\n");
		expect(lines).toHaveLength(3);
		expect(lines.map((line) => new URL(line).searchParams.get("file"))).toEqual([
			"a.md",
			"b.md",
			"c.md",
		]);
		expect(hoisted.notices.at(-1)).toBe("3 件の項目をコピーしました。");
	});

	it("削除されたファイルのリンクは、削除前のコミット(第一親)を指す", async () => {
		await copyBy("Obsidianリンクをまとめてコピー", [file("gone.md", "D"), file("kept.md")]);
		const [deleted, kept] = written[0].split("\n").map((line) => new URL(line));
		expect(deleted.searchParams.get("commit")).toBe(PARENT);
		expect(kept.searchParams.get("commit")).toBe(HASH);
	});

	it("パスは、リポジトリからの相対パスを改行でつないでコピーする", async () => {
		await copyBy("パスをまとめてコピー", [file("dir/a.md"), file("b.md")]);
		expect(written).toEqual(["dir/a.md\nb.md"]);
	});

	it("コミットハッシュは、同じコミットのファイルを複数選んでも1行にまとまる", async () => {
		await copyBy("コミットハッシュをコピー", [file("a.md"), file("b.md")]);
		expect(written).toEqual([HASH]);
	});

	it("内容は、選んだ版を読み、ファイルの順に改行でつないでコピーする", async () => {
		vi.mocked(readVersion).mockImplementation(
			async (_root, hash, path) => `${hash[0]}:${path}`,
		);
		await copyBy("この時点の内容をまとめてコピー", [file("a.md"), file("gone.md", "D")]);
		expect(readVersion).toHaveBeenCalledWith("C:/vault", HASH, "a.md");
		expect(readVersion).toHaveBeenCalledWith("C:/vault", PARENT, "gone.md");
		expect(written).toEqual(["a:a.md\nb:gone.md"]);
	});

	it("内容を読み取れないファイルがあれば、何もコピーせず理由を通知する", async () => {
		vi.mocked(readVersion).mockImplementation(async (_root, _hash, path) => {
			if (path === "image.png")
				throw new Error("バイナリーファイルはテキストとして表示できません。");
			return "text";
		});
		await copyBy("この時点の内容をまとめてコピー", [file("a.md"), file("image.png")]);
		expect(written).toEqual([]);
		expect(hoisted.notices).toEqual(["バイナリーファイルはテキストとして表示できません。"]);
	});

	it("GitHubのリンクは、originのリモートからファイルごとに組み立てて改行でつなぐ", async () => {
		vi.mocked(git).mockResolvedValue(Buffer.from("git@github.com:owner/repo.git\n"));
		await copyBy("GitHubリンクをまとめてコピー", [file("dir/a.md"), file("b.md")]);
		expect(written).toEqual([
			`https://github.com/owner/repo/blob/${HASH}/dir/a.md\nhttps://github.com/owner/repo/blob/${HASH}/b.md`,
		]);
	});

	it("originがGitHubでなければ、何もコピーせず理由を通知する", async () => {
		vi.mocked(git).mockResolvedValue(Buffer.from("https://example.com/repo.git\n"));
		await copyBy("GitHubリンクをコピー", [file("a.md")]);
		expect(written).toEqual([]);
		expect(hoisted.notices).toEqual(["originがGitHubのリポジトリではありません。"]);
	});

	it("削除前のコミットがないファイルがあっても項目は出せて、コピーするときに理由を通知する", async () => {
		const orphan = file("gone.md", "D", []);
		expect(() =>
			copyEntries(gitCopyOperations(plugin.app), [orphan, file("a.md")]),
		).not.toThrow();
		await copyBy("Obsidianリンクをまとめてコピー", [orphan, file("a.md")]);
		expect(written).toEqual([]);
		expect(hoisted.notices).toEqual(["削除前のコミットがありません。"]);
	});
});

describe("変更ファイルのメニュー", () => {
	it("タブのメニューも一覧と同じ操作とコピーのサブメニューを使う", async () => {
		const list = recordingMenu();
		const pane = recordingMenu();
		const target = file("a.md");
		populateGitFileMenu(list.menu, plugin, [target], vi.fn());
		populateGitVersionPaneMenu(pane.menu as unknown as Menu, plugin, target, true);
		expect(pane.titles).toEqual([SEPARATOR, ...list.titles.slice(1)]);
		expect(pane.submenus.get("コピー")).toEqual(list.submenus.get("コピー"));
		pane.clicks.get("コミットハッシュをコピー")!();
		await settle();
		expect(written).toEqual([HASH]);
	});

	it("変更元の情報がないタブでは差分を出さず、コピーは使える", () => {
		const { menu, titles, submenus } = recordingMenu();
		populateGitVersionPaneMenu(menu as unknown as Menu, plugin, file("a.md"), false);
		expect(titles).not.toContain("変更差分を表示");
		expect(submenus.get("コピー")).toContain("コミットハッシュをコピー");
	});
	it("1件なら、開く操作を出し、区切り線のあとにコピーをサブメニューへ畳む", () => {
		const { menu, titles, submenus } = recordingMenu();
		populateGitFileMenu(menu, plugin, [file("a.md")], vi.fn());
		expect(titles).toEqual([
			"この時点の内容を開く",
			"このファイルの履歴を表示",
			"変更差分を表示",
			"一時ファイルとして復元",
			"GitHubで開く",
			SEPARATOR,
			"コピー",
		]);
		expect(submenus.get("コピー")).toEqual([
			"Obsidianリンクをコピー",
			"この時点の内容をコピー",
			"GitHubリンクをコピー",
			"パスをコピー",
			"コミットハッシュをコピー",
		]);
	});

	it("削除されたファイルの開く項目は、削除前の内容を開くという名前にする", () => {
		const { menu, titles } = recordingMenu();
		populateGitFileMenu(menu, plugin, [file("a.md", "D")], vi.fn());
		expect(titles[0]).toBe("削除前の内容を開く");
	});

	it("1件なら、最初の項目を選ぶと、そのファイルを開く", () => {
		const { menu, clicks } = recordingMenu();
		const activate = vi.fn();
		const target = file("a.md");
		populateGitFileMenu(menu, plugin, [target], activate);
		clicks.get("この時点の内容を開く")!();
		expect(activate).toHaveBeenCalledExactlyOnceWith(target);
	});

	it("複数件なら、1つのファイルの版に対する操作は出さず、まとめてコピーする項目だけを出す", () => {
		const { menu, titles, submenus } = recordingMenu();
		populateGitFileMenu(menu, plugin, [file("a.md"), file("b.md")], vi.fn());
		expect(titles).toEqual(["コピー"]);
		expect(submenus.get("コピー")).toEqual([
			"Obsidianリンクをまとめてコピー",
			"この時点の内容をまとめてコピー",
			"GitHubリンクをまとめてコピー",
			"パスをまとめてコピー",
			"コミットハッシュをコピー",
		]);
	});

	it("複数件でコピーの項目を選ぶと、選んだすべてのファイルを改行でつないでコピーする", async () => {
		const { menu, submenus, clicks } = recordingMenu();
		populateGitFileMenu(menu, plugin, [file("a.md"), file("b.md")], vi.fn());
		expect(submenus.has("コピー")).toBe(true);
		clicks.get("パスをまとめてコピー")!();
		await settle();
		expect(written).toEqual(["a.md\nb.md"]);
	});

	it("ファイルが空なら何も出さない", () => {
		const { menu, titles } = recordingMenu();
		populateGitFileMenu(menu, plugin, [], vi.fn());
		expect(titles).toEqual([]);
	});
});

describe("obsidian://my-palette-git", () => {
	const leaf = { id: "tab" };

	beforeEach(() => {
		vi.mocked(openGitVersion).mockReset();
		vi.mocked(repositoryRoot).mockReset();
		vi.mocked(repositoryRoot).mockResolvedValue("C:/vault");
	});

	/** Obsidian が渡す形（vault は取り除かれ、path ではなく file が届く）で、登録されたハンドラーを取り出す。 */
	function protocolHandler(): (params: Record<string, string>) => void {
		let handler: ((params: Record<string, string>) => void) | undefined;
		const testPlugin = {
			app: { vault: { getName: () => "suizen" }, workspace: { getLeaf: () => leaf } },
			registerObsidianProtocolHandler: (
				_action: string,
				fn: (params: Record<string, string>) => void,
			) => {
				handler = fn;
			},
		} as unknown as MyPalettePlugin;
		registerGitProtocol(testPlugin);
		if (!handler) throw new Error("handler not registered");
		return handler;
	}

	it("vault を取り除かれた params でも、コミットと file の版を開く", async () => {
		protocolHandler()({ action: "my-palette-git", commit: HASH, file: "notes/a.md" });
		await settle();
		expect(openGitVersion).toHaveBeenCalledExactlyOnceWith(
			leaf,
			HASH,
			"notes/a.md",
			false,
			undefined,
			true,
		);
	});

	it("commit か file がなければ、開かずに理由を通知する", async () => {
		protocolHandler()({ action: "my-palette-git", commit: HASH });
		await settle();
		expect(openGitVersion).not.toHaveBeenCalled();
		expect(hoisted.notices).toHaveLength(1);
	});
});
