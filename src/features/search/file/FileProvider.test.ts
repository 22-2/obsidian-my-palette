import { beforeEach, describe, expect, it, vi } from "vitest";
import type { App, EventRef, TFile } from "obsidian";
import { FileProvider } from "src/features/search/file/FileProvider";

vi.mock("obsidian", () => ({
	parseFrontMatterTags: () => [],
	normalizePath: (path: string) => path,
}));

function tfile(path: string, mtime = 1): TFile {
	const basename = path.split("/").pop()?.replace(/\.md$/, "") ?? path;
	return { path, basename, extension: "md", stat: { mtime } } as unknown as TFile;
}

describe("ファイルプロバイダーのボールトイベント処理", () => {
	const vaultHandlers = new Map<string, (...args: never[]) => unknown>();
	const metadataHandlers = new Map<string, (...args: never[]) => unknown>();
	let files: TFile[];
	let frontmatter: Record<string, unknown>;

	beforeEach(() => {
		vaultHandlers.clear();
		metadataHandlers.clear();
		files = [tfile("untitled.md")];
		frontmatter = {};
	});

	function createProvider(openableFilesOnly = false): FileProvider {
		const app = {
			vault: {
				getFiles: () => [...files],
				getAbstractFileByPath: (path: string) =>
					files.find((file) => file.path === path) ?? null,
				on: (name: string, callback: (...args: never[]) => unknown): EventRef => {
					vaultHandlers.set(name, callback);
					return {} as EventRef;
				},
				offref: () => undefined,
				getConfig: () => undefined,
				getName: () => "test-vault",
				adapter: {},
			},
			metadataCache: {
				on: (name: string, callback: (...args: never[]) => unknown): EventRef => {
					metadataHandlers.set(name, callback);
					return {} as EventRef;
				},
				offref: () => undefined,
				getFileCache: () => ({ frontmatter }),
			},
			workspace: {
				getLastOpenFiles: () => [],
			},
			viewRegistry: {
				isExtensionRegistered: (extension: string) => extension === "md",
			},
		} as unknown as App;
		// 引数は既定値のままにし、最後の引数だけでオプションを渡す。
		return new FileProvider(
			app,
			() => [],
			undefined,
			undefined,
			undefined,
			undefined,
			undefined,
			() => openableFilesOnly,
		);
	}

	it("キーワードを検索し、プロパティ編集後に一致する証拠を更新します", async () => {
		frontmatter = { keywords: ["宇宙", "星空観察"] };
		const provider = createProvider();
		const request = { query: "宇宙 星空", mode: "file" as const };
		expect(await provider.search(request)).toMatchObject([
			{
				vaultPath: "untitled.md",
				primary: "untitled",
				matchedKeywords: ["宇宙", "星空観察"],
			},
		]);
		expect(await provider.search({ ...request, query: "" })).toMatchObject([
			{ matchedKeywords: undefined },
		]);
		frontmatter = { keywords: ["読書"] };
		metadataHandlers.get("changed")?.(files[0] as never);
		expect(await provider.search(request)).toHaveLength(0);
		expect(await provider.search({ ...request, query: "読書" })).toMatchObject([
			{ matchedKeywords: ["読書"] },
		]);
		provider.dispose();
	});

	it("`[key:value]` でプロパティを絞り込み、空のクエリの並びでも使えます", async () => {
		frontmatter = { status: "done" };
		const provider = createProvider();
		const request = { mode: "file" as const };
		expect(await provider.search({ ...request, query: "[status:done]" })).toMatchObject([
			{ vaultPath: "untitled.md", matchedProperties: ["status: done"] },
		]);
		expect(await provider.search({ ...request, query: "untitled [status]" })).toMatchObject([
			{ matchedProperties: ["status: done"] },
		]);
		expect(await provider.search({ ...request, query: "untitled" })).toMatchObject([
			{ matchedProperties: undefined },
		]);
		expect(await provider.search({ ...request, query: "[status:wip]" })).toHaveLength(0);
		frontmatter = { status: "wip" };
		metadataHandlers.get("changed")?.(files[0] as never);
		expect(await provider.search({ ...request, query: "[status:wip]" })).toHaveLength(1);
		expect(await provider.search({ ...request, query: "![status]" })).toHaveLength(0);
		provider.dispose();
	});

	it("除外のみを含むクエリの空のクエリ順序に残っているものをリストします。", async () => {
		files = [tfile("notes/alpha.md", 1), tfile("archive/beta.md", 3), tfile("gamma.md", 2)];
		const provider = createProvider();
		const request = { includeIgnored: false, mode: "file" as const };
		const blank = (await provider.search({ ...request, query: "" })).map(
			({ vaultPath }) => vaultPath,
		);
		expect(
			(await provider.search({ ...request, query: "!archive" })).map(
				({ vaultPath }) => vaultPath,
			),
		).toEqual(blank.filter((path) => !path.startsWith("archive/")));
		provider.dispose();
	});

	it("ファイルを非表示にします Obsidian は、開くことができるフィルターがオンになっている場合にのみ開くことができません", async () => {
		files = [
			tfile("note.md"),
			{
				path: "config.toml",
				basename: "config",
				extension: "toml",
				stat: { mtime: 1 },
			} as unknown as TFile,
		];
		const request = { query: "", includeIgnored: false, mode: "file" as const };
		const visiblePaths = async (openableFilesOnly: boolean): Promise<string[]> => {
			const provider = createProvider(openableFilesOnly);
			const paths = (await provider.search(request)).map(({ vaultPath }) => vaultPath);
			provider.dispose();
			return paths;
		};
		expect(await visiblePaths(false)).toEqual(["note.md", "config.toml"].sort());
		expect(await visiblePaths(true)).toEqual(["note.md"]);
	});

	it("Vault の名前変更イベント後に新しい名前でファイルを検索します", async () => {
		const provider = createProvider();
		expect(
			await provider.search({ query: "ungaki-", includeIgnored: false, mode: "file" }),
		).toHaveLength(0);

		const renamed = tfile("ungaki-test.md", 2);
		files = [renamed];
		vaultHandlers.get("rename")?.(renamed as never, "untitled.md" as never);

		const results = await provider.search({
			query: "ungaki-",
			includeIgnored: false,
			mode: "file",
		});
		expect(results.map((result) => result.vaultPath)).toContain("ungaki-test.md");
		expect(
			await provider.search({ query: "untitled", includeIgnored: false, mode: "file" }),
		).toHaveLength(0);
		provider.dispose();
	});

	it("既存のパスに対してmetadataCache deleteが起動されたときに、名前変更されたエントリを保持します。", async () => {
		const provider = createProvider();
		const renamed = tfile("ungaki-test.md", 2);
		files = [renamed];
		vaultHandlers.get("rename")?.(renamed as never, "untitled.md" as never);
		// Rename bookkeeping may surface as a spurious `deleted` for the new path.
		metadataHandlers.get("deleted")?.(renamed as never, null as never);

		const results = await provider.search({
			query: "ungaki-",
			includeIgnored: false,
			mode: "file",
		});
		expect(results.map((result) => result.vaultPath)).toContain("ungaki-test.md");
		provider.dispose();
	});

	it("削除されたパスがボールトから実際になくなったときにエントリを削除します", async () => {
		const provider = createProvider();
		const target = tfile("untitled.md");
		files = [];
		vaultHandlers.get("delete")?.(target as never);
		metadataHandlers.get("deleted")?.(target as never, null as never);

		expect(
			await provider.search({ query: "untitled", includeIgnored: false, mode: "file" }),
		).toHaveLength(0);
		provider.dispose();
	});

	// Obsidian のメタデータの解析・リンクの解決は非同期なので、削除の後に、削除済みの TFile に対して
	// `changed` や `resolve` が届くことがある。
	it.each(["changed", "resolve"])(
		"削除の後に遅れて届いた metadataCache %s で、削除済みのファイルを復活させません",
		async (eventName) => {
			const provider = createProvider();
			const target = files[0];
			files = [];
			vaultHandlers.get("delete")?.(target as never);
			metadataHandlers.get(eventName)?.(target as never);

			expect(
				await provider.search({ query: "untitled", includeIgnored: false, mode: "file" }),
			).toHaveLength(0);
			provider.dispose();
		},
	);

	it("同じパスに作り直されたファイルを、削除済みの古いファイルへの遅れたイベントで上書きしません", async () => {
		const provider = createProvider();
		const stale = files[0];
		const recreated = tfile("untitled.md", 5);
		files = [];
		vaultHandlers.get("delete")?.(stale as never);
		files = [recreated];
		vaultHandlers.get("create")?.(recreated as never);
		metadataHandlers.get("changed")?.(stale as never);

		const results = await provider.search({
			query: "untitled",
			includeIgnored: false,
			mode: "file",
		});
		expect(results).toHaveLength(1);
		expect(results[0].file).toBe(recreated);
		provider.dispose();
	});

	it("解決の完了イベントで、イベントを取りこぼした削除済みのファイルの項目を捨てます", async () => {
		const provider = createProvider();
		files = [];
		metadataHandlers.get("resolved")?.();

		expect(
			await provider.search({ query: "untitled", includeIgnored: false, mode: "file" }),
		).toHaveLength(0);
		provider.dispose();
	});
});
