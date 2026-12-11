import { afterEach, describe, expect, it } from "vitest";
import { mkdtemp, rm, writeFile, rename } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import {
	contentReference,
	git,
	githubFileUri,
	listChanges,
	listChangedPaths,
	listCommits,
	listFileHistory,
	obsidianGitUri,
	readVersion,
	readVersionBytes,
} from "src/features/git/gitClient";

let root = "";
afterEach(async () => {
	if (root) await rm(root, { recursive: true, force: true });
	root = "";
});

describe("Git history", () => {
	it("変更行を文字どおりに検索し、一致したファイルだけを返す", async () => {
		root = await mkdtemp(join(tmpdir(), "palette-git-"));
		await git(root, ["init"]);
		await git(root, ["config", "user.name", "Tester"]);
		await git(root, ["config", "user.email", "test@example.com"]);
		await writeFile(join(root, "a.md"), "before\n");
		await writeFile(join(root, "b.md"), "other\n");
		await git(root, ["add", "--all"]);
		await git(root, ["commit", "-m", "first"]);
		await writeFile(join(root, "a.md"), "彼女は笑った (少し)\n");
		await writeFile(join(root, "b.md"), "other changed\n");
		await git(root, ["add", "--all"]);
		await git(root, ["commit", "-m", "second"]);
		const hash = (await git(root, ["rev-parse", "HEAD"])).toString().trim();
		const matches = await listChangedPaths(root, { change: "笑った (少し)" });
		expect(matches.get(hash)).toEqual(new Set(["a.md"]));
		expect((await listChangedPaths(root, { change: "笑った (別)" })).size).toBe(0);
		await expect(listChangedPaths(root, { change: "改行\n検索" })).rejects.toThrow("改行");
		expect((await listChangedPaths(root, { file: "b.md" })).get(hash)).toEqual(
			new Set(["b.md"]),
		);
	}, 20_000);

	it("名前変更と内容の変更が同じコミットにある場合、変更前後のパスを対応付ける", async () => {
		root = await mkdtemp(join(tmpdir(), "palette-git-"));
		await git(root, ["init"]);
		await git(root, ["config", "user.name", "Tester"]);
		await git(root, ["config", "user.email", "test@example.com"]);
		await writeFile(join(root, "old.md"), "共通の長い行がここにあります\n".repeat(20));
		await git(root, ["add", "--all"]);
		await git(root, ["commit", "-m", "first"]);
		await rename(join(root, "old.md"), join(root, "new.md"));
		await writeFile(
			join(root, "new.md"),
			"共通の長い行がここにあります\n".repeat(20) + "追加した言葉\n",
		);
		await git(root, ["add", "--all"]);
		await git(root, ["commit", "-m", "rename and edit"]);
		const hash = (await git(root, ["rev-parse", "HEAD"])).toString().trim();
		expect((await listChangedPaths(root, { change: "追加した言葉" })).get(hash)).toEqual(
			new Set(["old.md", "new.md"]),
		);
		expect((await listChangedPaths(root, { file: "old.md" })).get(hash)).toContain("old.md");
	}, 20_000);
	it("reads binary history without changing its bytes", async () => {
		root = await mkdtemp(join(tmpdir(), "palette-git-"));
		await git(root, ["init"]);
		await git(root, ["config", "user.name", "Tester"]);
		await git(root, ["config", "user.email", "test@example.com"]);
		const bytes = Buffer.from([0, 255, 13, 10, 128]);
		await writeFile(join(root, "image.bin"), bytes);
		await git(root, ["add", "image.bin"]);
		await git(root, ["commit", "-m", "binary"]);
		const hash = (await git(root, ["rev-parse", "HEAD"])).toString().trim();
		expect(await readVersionBytes(root, hash, "image.bin")).toEqual(bytes);
		await expect(readVersion(root, hash, "image.bin")).rejects.toThrow();
	}, 20_000);
	it("includes branches and tags but ignores agent-only references", async () => {
		root = await mkdtemp(join(tmpdir(), "palette-git-"));
		await git(root, ["init"]);
		await git(root, ["config", "user.name", "Tester"]);
		await git(root, ["config", "user.email", "test@example.com"]);
		await git(root, ["commit", "--allow-empty", "-m", "Agent host session is a normal commit"]);
		const head = (await git(root, ["rev-parse", "HEAD"])).toString().trim();
		const tree = (await git(root, ["rev-parse", "HEAD^{tree}"])).toString().trim();
		const branchCommit = (
			await git(root, ["commit-tree", tree, "-p", head, "-m", "branch commit"])
		)
			.toString()
			.trim();
		const tagCommit = (await git(root, ["commit-tree", tree, "-p", head, "-m", "tag commit"]))
			.toString()
			.trim();
		const agentCommit = (
			await git(root, ["commit-tree", tree, "-p", head, "-m", "agent checkpoint"])
		)
			.toString()
			.trim();
		await git(root, ["update-ref", "refs/heads/other", branchCommit]);
		await git(root, ["update-ref", "refs/tags/saved", tagCommit]);
		await git(root, ["update-ref", "refs/agents/session/checkpoint", agentCommit]);
		const subjects = (await listCommits(root)).map((commit) => commit.subject);
		expect(subjects).toContain("Agent host session is a normal commit");
		expect(subjects).toContain("branch commit");
		expect(subjects).toContain("tag commit");
		expect(subjects).not.toContain("agent checkpoint");
	}, 20_000);

	it("reads root, renamed and deleted files with their exact historical contents", async () => {
		root = await mkdtemp(join(tmpdir(), "palette-git-"));
		await git(root, ["init"]);
		await git(root, ["config", "user.name", "Tester"]);
		await git(root, ["config", "user.email", "test@example.com"]);
		await writeFile(join(root, "古い & 名前.md"), "元の内容\n");
		await git(root, ["add", "--all"]);
		await git(root, ["commit", "-m", "追加"]);
		await rename(join(root, "古い & 名前.md"), join(root, "新しい名前.md"));
		await git(root, ["add", "--all"]);
		await git(root, ["commit", "-m", "移動"]);
		await rm(join(root, "新しい名前.md"));
		await git(root, ["add", "--all"]);
		await git(root, ["commit", "-m", "削除"]);
		const commits = await listCommits(root);
		expect(commits.map((commit) => commit.subject)).toEqual(["削除", "移動", "追加"]);
		const [deleted, moved, added] = commits;
		const byFile = await listChangedPaths(root, { file: "新しい名前.md" });
		expect(new Set(byFile.keys())).toEqual(new Set([deleted.hash, moved.hash]));
		expect(byFile.get(deleted.hash)).toEqual(new Set(["新しい名前.md"]));
		expect(new Set((await listChangedPaths(root, { file: "*.md" })).keys())).toEqual(
			new Set(commits.map((commit) => commit.hash)),
		);
		const history = await listFileHistory(root, deleted.hash, "新しい名前.md");
		expect(
			history.map(({ commit, change }) => [commit.subject, change.path, change.oldPath]),
		).toEqual([
			["削除", "新しい名前.md", undefined],
			["移動", "新しい名前.md", "古い & 名前.md"],
			["追加", "古い & 名前.md", undefined],
		]);
		expect(
			(await listFileHistory(root, moved.hash, "新しい名前.md")).map(
				({ commit }) => commit.subject,
			),
		).toEqual(["移動", "追加"]);
		expect(await listChanges(root, added)).toEqual([{ status: "A", path: "古い & 名前.md" }]);
		expect(await listChanges(root, moved)).toEqual([
			{ status: "R100", path: "新しい名前.md", oldPath: "古い & 名前.md" },
		]);
		const [change] = await listChanges(root, deleted);
		expect(change).toEqual({ status: "D", path: "新しい名前.md" });
		const ref = contentReference(deleted, change);
		expect(ref.hash).toBe(moved.hash);
		expect(await readVersion(root, ref.hash, ref.path)).toBe("元の内容\n");
	}, 20_000);

	it("creates stable, encoded links and rejects invalid revisions", () => {
		const hash = "a".repeat(40);
		const uri = new URL(obsidianGitUri("小説 vault", hash, "資料/設定 & 旧.md"));
		expect(uri.toString()).not.toContain("+");
		expect(uri.searchParams.get("vault")).toBe("小説 vault");
		expect(uri.searchParams.has("path")).toBe(false);
		expect(uri.searchParams.get("file")).toBe("資料/設定 & 旧.md");
		expect(uri.searchParams.get("commit")).toBe(hash);
		expect(githubFileUri("git@github.com:user/repo.git", hash, "資料/a b.md")).toBe(
			`https://github.com/user/repo/blob/${hash}/%E8%B3%87%E6%96%99/a%20b.md`,
		);
		expect(githubFileUri("https://example.com/user/repo.git", hash, "a.md")).toBeUndefined();
		expect(() => obsidianGitUri("v", "HEAD", "a.md")).toThrow();
	});
});
