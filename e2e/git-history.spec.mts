import type { Locator, Page } from "@playwright/test";
import { execFileSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { basename, relative } from "node:path";
import { expect, test } from "./fixtures.mts";
import {
	closePalette,
	menuItems,
	openHomeWith,
	pluginVaultOptions,
	runPaletteCommand,
	t,
} from "./support.mts";

test.use({ vaultOptions: pluginVaultOptions() });

/** Flips the matched-files switch in the options menu, which stays open after the click. */
async function flipMatchesOnly(page: Page, palette: Locator): Promise<void> {
	await palette.locator(".my-palette-options-button").click();
	await menuItems(page)
		.filter({ hasText: t("git.files.showMatches") })
		.click();
	await page.keyboard.press("Escape");
	await page.locator(".menu").waitFor({ state: "detached" });
}

test("finds text in a read-only Git version", async ({ obsidian }) => {
	await obsidian.createNote("履歴.md", "過去の本文\n探したい文字\n");
	const root = await obsidian.evaluateApp(() =>
		(app.vault.adapter as unknown as { getBasePath(): string }).getBasePath(),
	);
	const git = (...args: string[]) => execFileSync("git", args, { cwd: root, windowsHide: true });
	git("init");
	git("config", "user.name", "Tester");
	git("config", "user.email", "test@example.com");
	git("add", "--", "履歴.md");
	git("commit", "-m", "保存");
	const hash = git("rev-parse", "HEAD").toString().trim();
	await obsidian.evaluateApp(async () => {
		const file = app.vault.getFileByPath("履歴.md");
		if (!file) throw new Error("履歴.md が見つかりません");
		await app.vault.modify(file, "現在の本文\n");
	});
	await obsidian.evaluateApp(async (hash) => {
		await app.workspace.getLeaf("tab").setViewState({
			type: "my-palette-git-version",
			active: true,
			state: { hash, path: "履歴.md" },
		});
	}, hash);
	await expect(obsidian.page.locator(".my-palette-git-version .cm-content")).toContainText(
		"過去の本文",
	);
	await obsidian.page.keyboard.press("Control+f");
	const search = obsidian.page.locator(".my-palette-git-version .cm-search input[name=search]");
	await expect(search).toBeVisible();
	await search.pressSequentially("探したい文字");
	await expect(obsidian.page.locator(".my-palette-git-version .cm-searchMatch")).toContainText(
		"探したい文字",
	);
	await search.press("Enter");
	await expect(
		obsidian.page.locator(".my-palette-git-version .cm-searchMatch-selected"),
	).toContainText("探したい文字");
});

test("filters commits by Git fields and combines file conditions", async ({ obsidian }) => {
	const root = await obsidian.evaluateApp(() =>
		(app.vault.adapter as unknown as { getBasePath(): string }).getBasePath(),
	);
	const git = (...args: string[]) => execFileSync("git", args, { cwd: root, windowsHide: true });
	git("init");
	git("config", "user.name", "Alice");
	git("config", "user.email", "test@example.com");
	await obsidian.createNote("alpha.md", "彼女は笑った (少し)\n");
	git("add", "--", "alpha.md");
	execFileSync("git", ["commit", "-m", "修正 メニュー"], {
		cwd: root,
		windowsHide: true,
		env: {
			...process.env,
			GIT_AUTHOR_DATE: "2026-01-15T12:00:00+09:00",
			GIT_COMMITTER_DATE: "2026-01-15T12:00:00+09:00",
		},
	});
	const first = git("rev-parse", "HEAD").toString().trim();
	git("config", "user.name", "Bob");
	await obsidian.createNote("alpha.md", "彼女は笑った (少し)\n追加行\n");
	await obsidian.createNote("beta.md", "彼女は笑った (少し)\n");
	git("add", "--", "alpha.md", "beta.md");
	execFileSync("git", ["commit", "-m", "追加 ノート"], {
		cwd: root,
		windowsHide: true,
		env: {
			...process.env,
			GIT_AUTHOR_DATE: "2026-02-15T12:00:00+09:00",
			GIT_COMMITTER_DATE: "2026-02-15T12:00:00+09:00",
		},
	});
	const page = await openHomeWith(obsidian, "git ");
	const palette = page.locator(".my-palette-suggest-modal").first();
	const input = palette.locator(".prompt-input");
	const entries = palette.locator(".suggestion-item");
	await expect(entries).toHaveCount(2);
	for (const [query, expected] of [
		['message:"修正 メニュー" author:Alice', "修正 メニュー"],
		[`commit:${first.slice(0, 8)}`, "修正 メニュー"],
		["after:2026-02-15 before:2026-02-15", "追加 ノート"],
		["file:alpha !author:Bob", "修正 メニュー"],
		["file:*.md !author:Alice", "追加 ノート"],
		["<file:alpha | author:Bob> !message:修正", "追加 ノート"],
		['change:"笑った (少し)" file:alpha', "修正 メニュー"],
		['change:"笑った (少し)" file:beta', "追加 ノート"],
	] as const) {
		await input.fill(query);
		await expect(entries).toHaveCount(1);
		await expect(entries.first()).toContainText(expected);
	}
	await input.fill('change:"笑った (少し)"');
	await expect(entries).toHaveCount(2);
	await expect(entries.filter({ hasText: "追加 ノート" })).toContainText("beta.md");
	await expect(entries.filter({ hasText: "修正 メニュー" })).toContainText("alpha.md");
	await entries.filter({ hasText: "追加 ノート" }).dblclick();
	await expect(entries).toHaveCount(1);
	await expect(entries.first()).toContainText("beta.md");
	await flipMatchesOnly(page, palette);
	await expect(entries).toHaveCount(2);
	await expect(entries.filter({ hasText: "alpha.md" })).toBeVisible();
	await flipMatchesOnly(page, palette);
	await expect(entries).toHaveCount(1);
	await expect(entries.first()).toContainText("beta.md");
	await input.press("Escape");
	await expect(input).toHaveValue('change:"笑った (少し)"');
	await expect(entries).toHaveCount(2);
});

for (const surface of ["sidebar", "table"] as const) {
	test(`${surface} switches between matched and all changed files`, async ({ obsidian }) => {
		const root = await obsidian.evaluateApp(() =>
			(app.vault.adapter as unknown as { getBasePath(): string }).getBasePath(),
		);
		const git = (...args: string[]) =>
			execFileSync("git", args, { cwd: root, windowsHide: true });
		git("init");
		git("config", "user.name", "Tester");
		git("config", "user.email", "test@example.com");
		await obsidian.createNote("hit.md", "検索語\n");
		await obsidian.createNote("other.md", "別の文章\n");
		git("add", "--", "hit.md", "other.md");
		git("commit", "-m", "両方追加");
		await runPaletteCommand(
			obsidian,
			surface === "sidebar" ? "open-sidebar-palette" : "open-table-palette",
		);
		const palette = obsidian.page.locator(".my-palette-view").last();
		const input = palette.locator(".prompt-input");
		await input.fill("git change:検索語");
		const entries = palette.locator(".suggestion-item");
		await expect(entries).toHaveCount(1);
		await expect(entries.first()).toContainText("hit.md");
		await entries.first().dblclick();
		await expect(entries).toHaveCount(1);
		await expect(entries.first()).toContainText("hit.md");
		await flipMatchesOnly(obsidian.page, palette);
		await expect(entries).toHaveCount(2);
		await expect(entries.filter({ hasText: "other.md" })).toBeVisible();
		await flipMatchesOnly(obsidian.page, palette);
		await expect(entries).toHaveCount(1);
	});
}

for (const surface of ["modal", "sidebar", "table"] as const) {
	test(`${surface} middle-click opens deleted Git files in a read-only background tab`, async ({
		obsidian,
	}) => {
		await obsidian.createNote("履歴.md", "削除前の本文\n");
		const root = await obsidian.evaluateApp(() =>
			(app.vault.adapter as unknown as { getBasePath(): string }).getBasePath(),
		);
		const git = (...args: string[]) =>
			execFileSync("git", args, { cwd: root, windowsHide: true });
		git("init");
		git("config", "user.name", "Tester");
		git("config", "user.email", "test@example.com");
		git("add", "--", "履歴.md");
		git("commit", "-m", "追加");
		const parent = git("rev-parse", "HEAD").toString().trim();
		git("rm", "--", "履歴.md");
		git("commit", "-m", "削除");
		await obsidian.createNote("開いている.md", "現在の内容");
		await obsidian.open("開いている.md");
		const page = surface === "modal" ? await openHomeWith(obsidian, "git ") : obsidian.page;
		if (surface !== "modal") {
			await runPaletteCommand(
				obsidian,
				surface === "sidebar" ? "open-sidebar-palette" : "open-table-palette",
			);
		}
		const palette =
			surface === "modal"
				? page.locator(".my-palette-suggest-modal").first()
				: page.locator(".my-palette-view").last();
		const input = palette.locator(".prompt-input");
		if (surface !== "modal") await input.fill("git ");
		await input.fill("削除");
		const commit = palette.locator(".suggestion-item").filter({ hasText: "削除" });
		await expect(commit).toBeVisible();
		await commit.click({ button: "middle" });
		expect(
			await obsidian.evaluateApp(
				() => app.workspace.getLeavesOfType("my-palette-git-version").length,
			),
		).toBe(0);
		await commit.dblclick();
		const file = palette.locator(".suggestion-item").filter({ hasText: "履歴.md" });
		await expect(file).toBeVisible();
		const activeBefore = await obsidian.evaluateApp(() =>
			app.workspace.getMostRecentLeaf()?.view.getViewType(),
		);
		await file.click({ button: "middle" });
		await expect
			.poll(() =>
				obsidian.evaluateApp(() =>
					app.workspace
						.getLeavesOfType("my-palette-git-version")
						.map((leaf) => leaf.getViewState().state),
				),
			)
			.toEqual([expect.objectContaining({ hash: parent, path: "履歴.md", preview: false })]);
		await expect
			.poll(() =>
				obsidian.evaluateApp(() => app.workspace.getMostRecentLeaf()?.view.getViewType()),
			)
			.toBe(activeBefore);
		await expect(file).toBeVisible();
		await obsidian.evaluateApp(async () => {
			const leaf = app.workspace.getLeavesOfType("my-palette-git-version")[0];
			await app.workspace.revealLeaf(leaf);
		});
		const content = page.locator(".my-palette-git-version .cm-content");
		await expect(content).toContainText("削除前の本文");
		await expect(content).toHaveAttribute("contenteditable", "false");
	});
}

test("opens committed content and copies a link to a deleted file", async ({ obsidian }) => {
	await obsidian.createNote("過去のメモ.md", "昔の本文\n");
	const root = await obsidian.evaluateApp(() =>
		(app.vault.adapter as unknown as { getBasePath(): string }).getBasePath(),
	);
	const git = (...args: string[]) => execFileSync("git", args, { cwd: root, windowsHide: true });
	git("init");
	git("config", "user.name", "Tester");
	git("config", "user.email", "test@example.com");
	git("remote", "add", "origin", "https://github.com/example/repo.git");
	git("add", "--", "過去のメモ.md");
	git("commit", "-m", "追加");
	const parent = git("rev-parse", "HEAD").toString().trim();
	git("rm", "--", "過去のメモ.md");
	git("commit", "-m", "削除しました");
	const tree = git("rev-parse", "HEAD^{tree}").toString().trim();
	const checkpoint = git("commit-tree", tree, "-p", parent, "-m", "Agent host session checkpoint")
		.toString()
		.trim();
	git("update-ref", "refs/agents/session/checkpoint", checkpoint);
	const page = await openHomeWith(obsidian, "git ");
	const palette = page.locator(".my-palette-suggest-modal").first();
	await expect(
		palette.locator(".suggestion-item").filter({ hasText: "削除しました" }),
	).toBeVisible();
	await expect(
		palette.locator(".suggestion-item").filter({ hasText: "Agent host session" }),
	).toHaveCount(0);
	await palette.locator(".prompt-input").fill("削除しました");
	const commit = palette.locator(".suggestion-item").filter({ hasText: "削除しました" });
	await expect(commit).toBeVisible();
	await commit.click();
	await page.keyboard.press("Enter");
	await expect(page.locator(".my-palette-suggest-modal")).toHaveCount(1);
	await expect(palette.locator(".my-palette-mode-chip")).toContainText("git ›");
	const changes = page.locator(".my-palette-suggest-modal").last();
	const file = changes.locator(".suggestion-item").filter({ hasText: "過去のメモ.md" });
	await expect(file).toContainText("D");
	await changes.locator(".prompt-input").fill("メモ");
	await expect(file).toBeVisible();
	await changes.locator(".prompt-input").press("ArrowRight");
	await expect(page.locator(".my-palette-git-version .cm-content")).toContainText("昔の本文");
	await expect(changes.locator(".prompt-input")).toBeFocused();
	await changes.locator(".prompt-input").press("ArrowRight");
	await expect
		.poll(() =>
			obsidian.evaluateApp(
				() => app.workspace.getLeavesOfType("my-palette-git-version").length,
			),
		)
		.toBe(1);
	await closePalette(page);
	await runPaletteCommand(obsidian, "open-home");
	await expect(palette.locator(".prompt-input")).toHaveValue("メモ");
	await expect(file).toBeVisible();
	await palette.locator(".prompt-input").focus();
	await page.keyboard.press("Escape");
	await expect(palette.locator(".prompt-input")).toHaveValue("削除しました");
	await expect(commit).toHaveClass(/is-active/);
	await page.keyboard.press("Enter");
	await expect(file).toBeVisible();
	await file.click({ button: "right" });
	await expect(menuItems(page)).toHaveText([
		t("git.openDeleted"),
		t("git.fileHistory"),
		t("git.diff"),
		t("git.restoreCopy"),
		t("git.openGithub"),
		t("menu.copy"),
	]);
	await menuItems(page)
		.filter({ hasText: t("menu.copy") })
		.click();
	await expect(menuItems(page)).toContainText([
		t("git.copyObsidian"),
		t("git.copyContent"),
		t("git.copyGithub"),
		t("git.copyPath"),
		t("git.copyHash"),
	]);
	await menuItems(page)
		.filter({ hasText: t("git.copyGithub") })
		.click();
	await expect
		.poll(() => obsidian.evaluateApp(() => navigator.clipboard.readText()))
		.toContain(`https://github.com/example/repo/blob/${parent}/`);
	await file.click({ button: "right" });
	await menuItems(page)
		.filter({ hasText: t("menu.copy") })
		.click();
	await menuItems(page)
		.filter({ hasText: t("git.copyObsidian") })
		.click();
	await expect
		.poll(() => obsidian.evaluateApp(() => navigator.clipboard.readText()))
		.toContain("obsidian://my-palette-git?");
	const copied = await obsidian.evaluateApp(() => navigator.clipboard.readText());
	const uri = new URL(copied);
	expect(uri.searchParams.get("commit")).toBe(parent);
	expect(uri.searchParams.get("file")).toBe("過去のメモ.md");
	await file.click();
	await palette.locator(".prompt-input").focus();
	await page.keyboard.press("Enter");
	await expect(palette).toBeHidden();
	const content = page.locator(".workspace-leaf.mod-active .my-palette-git-version .cm-content");
	await expect(content).toContainText("昔の本文");
	await content.click();
	await page.keyboard.type("変更");
	await expect(content).not.toContainText("変更");
	await page
		.locator(".mod-root .workspace-tab-header.is-active")
		.last()
		.click({ button: "right" });
	await expect(menuItems(page).filter({ hasText: t("git.restoreCopy") })).toBeVisible();
	await expect(menuItems(page).filter({ hasText: t("git.diff") })).toBeVisible();
	await menuItems(page)
		.filter({ hasText: t("menu.copy") })
		.hover();
	await expect(menuItems(page).filter({ hasText: t("git.copyHash") })).toBeVisible();
	await menuItems(page)
		.filter({ hasText: t("git.copyHash") })
		.click();
	const deletedHash = git("rev-parse", "HEAD").toString().trim();
	await expect
		.poll(() => obsidian.evaluateApp(() => navigator.clipboard.readText()))
		.toBe(deletedHash);
	await page
		.locator(".mod-root .workspace-tab-header.is-active")
		.last()
		.click({ button: "right" });
	await menuItems(page)
		.filter({ hasText: t("git.fileHistory") })
		.click();
	const history = page.locator(".my-palette-suggest-modal").last();
	await expect(history.locator(".suggestion-item")).toHaveCount(2);
	await expect(history.locator(".suggestion-item")).toContainText(["削除しました", "追加"]);
	await history.locator(".prompt-input").fill("追加");
	await expect(history.locator(".suggestion-item")).toHaveCount(1);
	await history.locator(".suggestion-item").first().click({ button: "right" });
	await expect(menuItems(page).filter({ hasText: t("git.diff") })).toBeVisible();
	await page.keyboard.press("Escape");
	await page.keyboard.press("Escape");
	await page
		.locator(".mod-root .workspace-tab-header.is-active")
		.last()
		.click({ button: "right" });
	await menuItems(page)
		.filter({ hasText: t("git.restoreCopy") })
		.click();
	const activePath = () =>
		obsidian.evaluateApp(() => {
			const path = app.workspace.activeLeaf?.view.getState().file;
			return typeof path === "string" && path.startsWith("file:") ? path.slice(5) : "";
		});
	await expect.poll(activePath).not.toBe("");
	const restored = await activePath();
	expect(relative(tmpdir(), restored)).not.toMatch(/^\.\./);
	expect(readFileSync(restored, "utf8")).toBe("昔の本文\n");
});

test("previews file history without closing the list or losing input focus", async ({
	obsidian,
}) => {
	await obsidian.createNote("履歴.md", "過去の本文\n");
	const root = await obsidian.evaluateApp(() =>
		(app.vault.adapter as unknown as { getBasePath(): string }).getBasePath(),
	);
	const git = (...args: string[]) => execFileSync("git", args, { cwd: root, windowsHide: true });
	git("init");
	git("config", "user.name", "Tester");
	git("config", "user.email", "test@example.com");
	git("add", "--", "履歴.md");
	git("commit", "-m", "保存");
	const hash = git("rev-parse", "HEAD").toString().trim();
	const page = await openHomeWith(obsidian, "git ");
	const palette = page.locator(".my-palette-suggest-modal").first();
	await palette.locator(".suggestion-item").filter({ hasText: "保存" }).dblclick();
	await palette
		.locator(".suggestion-item")
		.filter({ hasText: "履歴.md" })
		.click({ button: "right" });
	await menuItems(page)
		.filter({ hasText: t("git.fileHistory") })
		.click();
	const history = page.locator(".my-palette-suggest-modal").last();
	await expect(history.locator(".suggestion-item")).toHaveCount(1);
	await history.locator(".prompt-input").press("ArrowRight");
	await expect
		.poll(() =>
			obsidian.evaluateApp(() =>
				app.workspace
					.getLeavesOfType("my-palette-git-version")
					.filter((leaf) => leaf.view.getState().preview === true)
					.map((leaf) => leaf.view.getState().hash),
			),
		)
		.toEqual([hash]);
	await expect(page.locator(".my-palette-git-version .cm-content")).toContainText("過去の本文");
	await expect(history.locator(".prompt-input")).toBeFocused();
	await history.locator(".prompt-input").press("ArrowRight");
	await expect
		.poll(() =>
			obsidian.evaluateApp(
				() =>
					app.workspace
						.getLeavesOfType("my-palette-git-version")
						.filter((leaf) => leaf.view.getState().preview === true).length,
			),
		)
		.toBe(1);
	await expect(history).toBeVisible();
});

test("middle-click opens a file history entry in a background tab", async ({ obsidian }) => {
	await obsidian.createNote("履歴.md", "過去の本文\n");
	const root = await obsidian.evaluateApp(() =>
		(app.vault.adapter as unknown as { getBasePath(): string }).getBasePath(),
	);
	const git = (...args: string[]) => execFileSync("git", args, { cwd: root, windowsHide: true });
	git("init");
	git("config", "user.name", "Tester");
	git("config", "user.email", "test@example.com");
	git("add", "--", "履歴.md");
	git("commit", "-m", "保存");
	const hash = git("rev-parse", "HEAD").toString().trim();
	await obsidian.createNote("現在.md", "現在の内容");
	await obsidian.open("現在.md");
	const page = await openHomeWith(obsidian, "git ");
	const palette = page.locator(".my-palette-suggest-modal").first();
	await palette.locator(".suggestion-item").filter({ hasText: "保存" }).dblclick();
	await palette
		.locator(".suggestion-item")
		.filter({ hasText: "履歴.md" })
		.click({ button: "right" });
	await menuItems(page)
		.filter({ hasText: t("git.fileHistory") })
		.click();
	const history = page.locator(".my-palette-suggest-modal").last();
	const entry = history.locator(".suggestion-item").filter({ hasText: "保存" });
	await expect(entry).toBeVisible();
	await entry.click({ button: "middle" });
	await expect
		.poll(() =>
			obsidian.evaluateApp(() =>
				app.workspace
					.getLeavesOfType("my-palette-git-version")
					.map((leaf) => leaf.view.getState()),
			),
		)
		.toEqual([expect.objectContaining({ hash, path: "履歴.md", preview: false })]);
	await expect
		.poll(() => obsidian.evaluateApp(() => app.workspace.getActiveFile()?.path))
		.toBe("現在.md");
	await expect(history).toBeVisible();
	await expect(history.locator(".prompt-input")).toBeFocused();
});

test("restores an editable copy without overwriting the current file", async ({ obsidian }) => {
	await obsidian.createNote("folder/復元.md", "以前の本文\n");
	const root = await obsidian.evaluateApp(() =>
		(app.vault.adapter as unknown as { getBasePath(): string }).getBasePath(),
	);
	const git = (...args: string[]) => execFileSync("git", args, { cwd: root, windowsHide: true });
	git("init");
	git("config", "user.name", "Tester");
	git("config", "user.email", "test@example.com");
	git("add", "--", "folder/復元.md");
	git("commit", "-m", "保存した内容");
	await obsidian.createNote("folder/復元.md", "現在の本文\n");
	const page = await openHomeWith(obsidian, "git ");
	const palette = page.locator(".my-palette-suggest-modal").first();
	await palette.locator(".suggestion-item").filter({ hasText: "保存した内容" }).dblclick();
	const file = palette.locator(".suggestion-item").filter({ hasText: "復元.md" });
	await file.click({ button: "right" });
	await menuItems(page)
		.filter({ hasText: t("git.restoreCopy") })
		.click();
	const activePath = () =>
		obsidian.evaluateApp(() => {
			const path = app.workspace.activeLeaf?.view.getState().file;
			return typeof path === "string" && path.startsWith("file:") ? path.slice(5) : "";
		});
	await expect.poll(activePath).not.toBe("");
	const restoredPath = await activePath();
	expect(relative(tmpdir(), restoredPath)).not.toMatch(/^\.\./);
	expect(basename(restoredPath)).toBe("復元.md");
	expect(readFileSync(restoredPath, "utf8")).toBe("以前の本文\n");
	expect(await obsidian.evaluateApp(() => app.vault.adapter.read("folder/復元.md"))).toBe(
		"現在の本文\n",
	);
	const editor = page.locator(".workspace-leaf.mod-active .cm-content");
	await expect(editor).toContainText("以前の本文");
	await editor.click();
	await page.keyboard.insertText("追記");
	await expect(editor).toContainText("追記");
	await expect.poll(() => readFileSync(restoredPath, "utf8")).toContain("追記");
	await runPaletteCommand(obsidian, "open-home");
	const reopened = page.locator(".my-palette-suggest-modal").first();
	const restoredFile = reopened.locator(".suggestion-item").filter({ hasText: "復元.md" });
	await expect(restoredFile).toBeVisible();
	await restoredFile.click({ button: "right" });
	await menuItems(page)
		.filter({ hasText: t("git.restoreCopy") })
		.click();
	await expect.poll(activePath).not.toBe(restoredPath);
	const second = await activePath();
	expect(relative(tmpdir(), second)).not.toMatch(/^\.\./);
	expect(readFileSync(second, "utf8")).toBe("以前の本文\n");
});

test("compares committed versions side by side without editing either", async ({ obsidian }) => {
	await obsidian.createNote("比較.md", "変更前\n");
	const root = await obsidian.evaluateApp(() =>
		(app.vault.adapter as unknown as { getBasePath(): string }).getBasePath(),
	);
	const git = (...args: string[]) => execFileSync("git", args, { cwd: root, windowsHide: true });
	git("init");
	git("config", "user.name", "Tester");
	git("config", "user.email", "test@example.com");
	git("add", "--", "比較.md");
	git("commit", "-m", "最初");
	await obsidian.createNote("比較.md", "変更後\n");
	git("add", "--", "比較.md");
	git("commit", "-m", "更新");
	const page = await openHomeWith(obsidian, "git ");
	const commit = page
		.locator(".my-palette-suggest-modal")
		.first()
		.locator(".suggestion-item")
		.filter({ hasText: "更新" });
	await expect(commit).toBeVisible();
	await commit.dblclick();
	const file = page
		.locator(".my-palette-suggest-modal")
		.last()
		.locator(".suggestion-item")
		.filter({ hasText: "比較.md" });
	await file.click({ button: "right" });
	await menuItems(page)
		.filter({ hasText: t("git.diff") })
		.click();
	const diff = page.locator(".my-palette-git-diff");
	const before = diff.locator(".cm-merge-a .cm-content");
	const after = diff.locator(".cm-merge-b .cm-content");
	await expect(before).toContainText("変更前");
	await expect(after).toContainText("変更後");
	await expect(diff.locator(".cm-merge-a .cm-changedLine")).toHaveCount(1);
	await expect(diff.locator(".cm-merge-b .cm-changedLine")).toHaveCount(1);
	await after.click();
	await page.keyboard.insertText("not-editable");
	await expect(after).not.toContainText("not-editable");
});

for (const surface of ["sidebar", "table"] as const) {
	test(`${surface} keeps navigation and returns to the selected commit`, async ({ obsidian }) => {
		await obsidian.createNote("項目.md", "本文\n");
		const root = await obsidian.evaluateApp(() =>
			(app.vault.adapter as unknown as { getBasePath(): string }).getBasePath(),
		);
		const git = (...args: string[]) =>
			execFileSync("git", args, { cwd: root, windowsHide: true });
		git("init");
		git("config", "user.name", "Tester");
		git("config", "user.email", "test@example.com");
		git("add", "--", "項目.md");
		git("commit", "-m", "特別なコミット");
		await runPaletteCommand(
			obsidian,
			surface === "sidebar" ? "open-sidebar-palette" : "open-table-palette",
		);
		const page = obsidian.page;
		const palette = page.locator(".my-palette-view").last();
		const input = palette.locator(".prompt-input");
		await input.fill("git ");
		await input.fill("特別");
		const commit = palette.locator(".suggestion-item").filter({ hasText: "特別なコミット" });
		await expect(commit).toBeVisible();
		await commit.dblclick();
		await expect(page.locator(".my-palette-suggest-modal")).toHaveCount(0);
		const file = palette.locator(".suggestion-item").filter({ hasText: "項目.md" });
		await expect(file).toBeVisible();
		if (surface === "table") {
			await expect(palette.locator("th[data-column='status']")).toBeVisible();
			await expect(file.locator("td[data-column='status']")).toHaveText("A");
		}
		await input.fill("項目");
		await obsidian.evaluateApp(
			async (type) => {
				const view = app.workspace.getLeavesOfType(type)[0].view;
				await view.setState(view.getState(), { history: false });
			},
			surface === "sidebar" ? "my-palette-search" : "my-palette-table",
		);
		await expect(input).toHaveValue("項目");
		await expect(file).toBeVisible();
		await input.focus();
		if (surface === "table") {
			await input.fill("");
			await page.keyboard.press("Backspace");
		} else await page.keyboard.press("Escape");
		await expect(input).toHaveValue("特別");
		await expect(commit).toHaveClass(/is-active/);
		await page.keyboard.press("Escape");
		await expect(palette.locator(".my-palette-mode-chip")).toBeHidden();
	});
}

test("moves the current commit and its back navigation into the sidebar", async ({ obsidian }) => {
	await obsidian.createNote("移動.md", "本文\n");
	const root = await obsidian.evaluateApp(() =>
		(app.vault.adapter as unknown as { getBasePath(): string }).getBasePath(),
	);
	const git = (...args: string[]) => execFileSync("git", args, { cwd: root, windowsHide: true });
	git("init");
	git("config", "user.name", "Tester");
	git("config", "user.email", "test@example.com");
	git("add", "--", "移動.md");
	git("commit", "-m", "移動テスト");
	const page = await openHomeWith(obsidian, "git ");
	const modal = page.locator(".my-palette-suggest-modal");
	await modal.locator(".prompt-input").fill("移動テスト");
	await modal.locator(".suggestion-item").filter({ hasText: "移動テスト" }).dblclick();
	await modal.locator(".prompt-input").fill("移動");
	await expect(modal.locator(".suggestion-item").filter({ hasText: "移動.md" })).toBeVisible();
	await modal.locator(".my-palette-options-button").click();
	await menuItems(page)
		.filter({ hasText: t("menu.moveToRightSidebar") })
		.click();
	const sidebar = page.locator(".my-palette-view").last();
	const input = sidebar.locator(".prompt-input");
	await expect(input).toHaveValue("移動");
	await expect(sidebar.locator(".suggestion-item").filter({ hasText: "移動.md" })).toBeVisible();
	await page.keyboard.press("Escape");
	await expect(input).toHaveValue("移動テスト");
	await expect(sidebar.locator(".suggestion-item").filter({ hasText: "移動テスト" })).toHaveClass(
		/is-active/,
	);
});

test("copies the links, paths and hash of every selected Git file, one per line", async ({
	obsidian,
}) => {
	const names = ["複数A.md", "複数B.md", "複数C.md"];
	for (const name of names) await obsidian.createNote(name, `${name}の本文\n`);
	const root = await obsidian.evaluateApp(() =>
		(app.vault.adapter as unknown as { getBasePath(): string }).getBasePath(),
	);
	const git = (...args: string[]) => execFileSync("git", args, { cwd: root, windowsHide: true });
	git("init");
	git("config", "user.name", "Tester");
	git("config", "user.email", "test@example.com");
	git("add", "--", ...names);
	git("commit", "-m", "三つ追加");
	const hash = git("rev-parse", "HEAD").toString().trim();
	const page = await openHomeWith(obsidian, "git ");
	const palette = page.locator(".my-palette-suggest-modal").first();
	await palette.locator(".suggestion-item").filter({ hasText: "三つ追加" }).dblclick();
	const files = palette.locator(".suggestion-item").filter({ hasText: "複数" });
	await expect(files).toHaveCount(3);
	const clipboard = () => obsidian.evaluateApp(() => navigator.clipboard.readText());
	const openCopyMenu = async () => {
		await files.nth(0).click();
		await files.nth(1).click({ modifiers: ["Shift"] });
		await files.nth(1).click({ button: "right" });
		await expect(menuItems(page).first()).toHaveText(t("selection.header", { count: 2 }));
		await menuItems(page)
			.filter({ hasText: t("menu.copy") })
			.click();
	};

	await openCopyMenu();
	await expect(menuItems(page)).toContainText([
		t("git.copyObsidian.multiple"),
		t("git.copyContent.multiple"),
		t("git.copyGithub.multiple"),
		t("git.copyPath.multiple"),
		t("git.copyHash"),
	]);
	await expect(menuItems(page).filter({ hasText: t("git.diff") })).toHaveCount(0);
	await menuItems(page)
		.filter({ hasText: t("git.copyObsidian.multiple") })
		.click();
	await expect.poll(clipboard).toContain("obsidian://my-palette-git?");
	const links = (await clipboard()).split("\n").map((line) => new URL(line));
	expect(links).toHaveLength(2);
	for (const uri of links) expect(uri.searchParams.get("commit")).toBe(hash);
	// 選んだのは、一覧の先頭の2件。
	expect(links.map((uri) => uri.searchParams.get("file"))).toEqual(names.slice(0, 2));

	await openCopyMenu();
	await menuItems(page)
		.filter({ hasText: t("git.copyPath.multiple") })
		.click();
	await expect.poll(clipboard).toBe(names.slice(0, 2).join("\n"));

	await openCopyMenu();
	await menuItems(page)
		.filter({ hasText: t("git.copyContent.multiple") })
		.click();
	await expect.poll(clipboard).toContain("の本文");
	expect((await clipboard()).match(/の本文/g)).toHaveLength(2);

	await openCopyMenu();
	await menuItems(page)
		.filter({ hasText: t("git.copyHash") })
		.click();
	await expect.poll(clipboard).toBe(hash);

	// 1件だけ選んだときは、これまでどおり、そのファイル1つのリンクをコピーする。
	await files.nth(2).click({ button: "right" });
	await menuItems(page)
		.filter({ hasText: t("menu.copy") })
		.click();
	await menuItems(page)
		.filter({ hasText: t("git.copyObsidian") })
		.click();
	await expect.poll(clipboard).toContain("obsidian://my-palette-git?");
	expect((await clipboard()).split("\n")).toHaveLength(1);
});
