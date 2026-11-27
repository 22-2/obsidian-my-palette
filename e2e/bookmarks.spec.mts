import { expect, test } from "./fixtures.mts";
import type { ObsidianAPI } from "./fixtures.mts";
import {
	chooseOption,
	closePalette,
	confirmPalette,
	MODAL_INPUT,
	MODAL_ROW,
	menuItems,
	openHomeWith,
	openPaletteWith,
	PLUGIN_ID,
	pluginVaultOptions,
	rowLabels,
	runPaletteCommand,
} from "./support.mts";

test.use({ vaultOptions: pluginVaultOptions() });

interface Entry {
	type: string;
	title?: string;
	path?: string;
	items?: Entry[];
}

/** The core Bookmarks plugin's tree, reduced to the fields the actions change. */
function bookmarkTree(obsidian: ObsidianAPI): Promise<Entry[]> {
	return obsidian.evaluateApp(() => {
		const instance = (
			app as unknown as {
				internalPlugins: { getEnabledPluginById(id: string): { items: Entry[] } };
			}
		).internalPlugins.getEnabledPluginById("bookmarks");
		const strip = (items: Entry[]): Entry[] =>
			items.map(({ type, title, path, items }) => ({
				type,
				...(title ? { title } : {}),
				...(path ? { path } : {}),
				...(items ? { items: strip(items) } : {}),
			}));
		return strip(instance.items);
	});
}

test("files from Notes are bookmarked into a group created from the selector", async ({
	obsidian,
}) => {
	await obsidian.createNote("Alpha.md", "alpha");
	const page = await openPaletteWith(obsidian, "alpha");
	await expect(page.locator(MODAL_ROW).first()).toContainText("Alpha");
	await page.locator(MODAL_ROW).first().click({ button: "right" });
	await menuItems(page).filter({ hasText: "ブックマークに追加…" }).click();

	const selectorInput = page.locator(MODAL_INPUT).last();
	await selectorInput.fill("Reading");
	await expect(page.locator(MODAL_ROW).last()).toContainText("新しいグループ: Reading");
	await selectorInput.press("Enter");

	await expect
		.poll(() => bookmarkTree(obsidian))
		.toEqual([
			{ type: "group", title: "Reading", items: [{ type: "file", path: "Alpha.md" }] },
		]);
	// Bookmarking ends the action, so the modal palette closes behind the selector.
	await expect(page.locator(".my-palette-suggest-modal")).toHaveCount(0);
});

test("Bookmarks mode renames, moves and removes a bookmark", async ({ obsidian }) => {
	await obsidian.createNote("Alpha.md", "alpha");
	await obsidian.evaluateApp(() => {
		const instance = (
			app as unknown as {
				internalPlugins: {
					getEnabledPluginById(id: string): {
						addItem(item: unknown, parent?: unknown): void;
					};
				};
			}
		).internalPlugins.getEnabledPluginById("bookmarks");
		const group = { type: "group", title: "Reading", items: [], ctime: 1 };
		instance.addItem(group);
		instance.addItem({ type: "file", path: "Alpha.md", ctime: 1 }, group);
	});

	const page = await openHomeWith(obsidian, "bk ");
	await expect.poll(() => rowLabels(page)).toEqual(["Reading › Alpha.md"]);

	await page.locator(MODAL_ROW).first().click({ button: "right" });
	await menuItems(page).filter({ hasText: "ブックマークの名前を変更…" }).click();
	await page.locator(MODAL_INPUT).last().fill("First");
	await page.locator(MODAL_INPUT).last().press("Enter");
	await expect.poll(() => rowLabels(page)).toEqual(["Reading › First"]);

	await page.locator(MODAL_ROW).first().click({ button: "right" });
	await menuItems(page).filter({ hasText: "ブックマークのグループへ移動…" }).click();
	await expect(page.locator(MODAL_ROW).last()).toBeVisible();
	await page.locator(MODAL_INPUT).last().press("Enter");
	await expect.poll(() => rowLabels(page)).toEqual(["First"]);
	expect(await bookmarkTree(obsidian)).toEqual([
		{ type: "group", title: "Reading", items: [] },
		{ type: "file", title: "First", path: "Alpha.md" },
	]);

	await page.locator(MODAL_ROW).first().click({ button: "right" });
	await menuItems(page).filter({ hasText: "ブックマークから削除" }).click();
	await expect
		.poll(() => bookmarkTree(obsidian))
		.toEqual([{ type: "group", title: "Reading", items: [] }]);
	await expect.poll(() => rowLabels(page)).toEqual([]);
});

/** The Bookmarks view as the plugin saved it to data.json. */
function savedBookmarkView(obsidian: ObsidianAPI): Promise<string | undefined> {
	return obsidian.evaluateApp(async (pluginId) => {
		const raw = await app.vault.adapter.read(`.obsidian/plugins/${pluginId}/data.json`);
		return (JSON.parse(raw) as { bookmark?: { view?: string } }).bookmark?.view;
	}, PLUGIN_ID);
}

/** Alpha at the top, Beta in Reading, Gamma in Reading › Deep. */
async function seedBookmarkTree(obsidian: ObsidianAPI): Promise<void> {
	await obsidian.createNote("Alpha.md", "alpha");
	await obsidian.createNote("Beta.md", "beta");
	await obsidian.createNote("Gamma.md", "gamma");
	await obsidian.evaluateApp(() => {
		const instance = (
			app as unknown as {
				internalPlugins: {
					getEnabledPluginById(id: string): {
						addItem(item: unknown, parent?: unknown): void;
					};
				};
			}
		).internalPlugins.getEnabledPluginById("bookmarks");
		const reading = { type: "group", title: "Reading", items: [], ctime: 1 };
		const deep = { type: "group", title: "Deep", items: [], ctime: 1 };
		instance.addItem({ type: "file", path: "Alpha.md", ctime: 1 });
		instance.addItem(reading);
		instance.addItem({ type: "file", path: "Beta.md", ctime: 1 }, reading);
		instance.addItem(deep, reading);
		instance.addItem({ type: "file", path: "Gamma.md", ctime: 1 }, deep);
	});
}

test("the options menu switches Bookmarks to a tree that is entered group by group", async ({
	obsidian,
}) => {
	await seedBookmarkTree(obsidian);
	const page = await openHomeWith(obsidian, "bk ");
	await expect
		.poll(() => rowLabels(page))
		.toEqual(["Alpha.md", "Reading › Beta.md", "Reading › Deep › Gamma.md"]);

	await chooseOption(page, "ツリー");
	await expect.poll(() => rowLabels(page)).toEqual(["Alpha.md", "Reading"]);

	// Enter goes into the group, and Escape comes back with the same list.
	await page.locator(MODAL_INPUT).press("ArrowDown");
	await page.locator(MODAL_INPUT).press("Enter");
	await expect.poll(() => rowLabels(page)).toEqual(["Beta.md", "Deep"]);
	await expect(page.locator(MODAL_INPUT)).toHaveAttribute("placeholder", "「Reading」の中を検索");

	await page.locator(MODAL_INPUT).press("ArrowDown");
	await page.locator(MODAL_INPUT).press("Enter");
	await expect.poll(() => rowLabels(page)).toEqual(["Gamma.md"]);
	await expect(page.locator(MODAL_INPUT)).toHaveAttribute(
		"placeholder",
		"「Reading › Deep」の中を検索",
	);

	await page.locator(MODAL_INPUT).press("Escape");
	await expect.poll(() => rowLabels(page)).toEqual(["Beta.md", "Deep"]);
	await page.locator(MODAL_INPUT).press("Escape");
	await expect.poll(() => rowLabels(page)).toEqual(["Alpha.md", "Reading"]);

	// A query searches everything under the group that was entered.
	await page.locator(MODAL_INPUT).fill("gamma");
	await expect.poll(() => rowLabels(page)).toEqual(["Reading › Deep › Gamma.md"]);
});

test("the Bookmarks view is remembered and switching back leaves the groups", async ({
	obsidian,
}) => {
	await seedBookmarkTree(obsidian);
	const page = await openHomeWith(obsidian, "bk ");
	await chooseOption(page, "ツリー");
	await page.locator(MODAL_INPUT).press("ArrowDown");
	await page.locator(MODAL_INPUT).press("Enter");
	await expect.poll(() => rowLabels(page)).toEqual(["Beta.md", "Deep"]);

	// Flat has no groups to stand in, so switching returns to the whole list.
	await chooseOption(page, "フラット");
	await expect
		.poll(() => rowLabels(page))
		.toEqual(["Alpha.md", "Reading › Beta.md", "Reading › Deep › Gamma.md"]);

	await chooseOption(page, "ツリー");

	// The choice is written to data.json, and a palette opened afterwards starts in the tree.
	await expect.poll(() => savedBookmarkView(obsidian)).toBe("tree");
	await closePalette(page);
	await runPaletteCommand(obsidian, "open-home");
	await page.locator(MODAL_INPUT).waitFor();
	await expect.poll(() => rowLabels(page)).toEqual(["Alpha.md", "Reading"]);
});

test("removing a group in the tree asks first and takes its bookmarks with it", async ({
	obsidian,
}) => {
	await seedBookmarkTree(obsidian);
	const page = await openHomeWith(obsidian, "bk ");
	await chooseOption(page, "ツリー");
	await expect.poll(() => rowLabels(page)).toEqual(["Alpha.md", "Reading"]);

	await page.locator(MODAL_ROW).filter({ hasText: "Reading" }).click({ button: "right" });
	await menuItems(page).filter({ hasText: "ブックマークから削除" }).click();
	await expect(confirmPalette(page)).toBeVisible();
	expect(await bookmarkTree(obsidian)).toHaveLength(2);

	await page.keyboard.press("Control+Enter");
	await expect.poll(() => bookmarkTree(obsidian)).toEqual([{ type: "file", path: "Alpha.md" }]);
});

test("the options menu creates a group and adds the active note inside the group being viewed", async ({
	obsidian,
}) => {
	await seedBookmarkTree(obsidian);
	await obsidian.evaluateApp(async () => {
		const file = app.vault.getFileByPath("Alpha.md");
		if (file) await app.workspace.getLeaf().openFile(file);
	});
	const page = await openHomeWith(obsidian, "bk ");
	await chooseOption(page, "ツリー");
	await page.locator(MODAL_INPUT).press("ArrowDown");
	await page.locator(MODAL_INPUT).press("Enter");
	await expect.poll(() => rowLabels(page)).toEqual(["Beta.md", "Deep"]);

	const optionsButton = page.locator(".my-palette-suggest-modal .my-palette-options-button");
	await optionsButton.click();
	await page.locator(".menu .menu-item").filter({ hasText: "グループを作成…" }).click();
	await page.locator(MODAL_INPUT).last().fill("Later");
	await page.locator(MODAL_INPUT).last().press("Enter");
	await expect.poll(() => rowLabels(page)).toEqual(["Beta.md", "Deep", "Later"]);

	await optionsButton.click();
	await page.locator(".menu .menu-item").filter({ hasText: "ブックマークに追加" }).click();
	await page.locator(".menu .menu-item").filter({ hasText: "アクティブなノート" }).click();
	await expect.poll(() => rowLabels(page)).toEqual(["Beta.md", "Deep", "Later", "Alpha.md"]);

	const reading = (await bookmarkTree(obsidian)).find((entry) => entry.title === "Reading");
	expect(reading?.items?.map((entry) => entry.title ?? entry.path)).toEqual([
		"Beta.md",
		"Deep",
		"Later",
		"Alpha.md",
	]);
});

test("Bookmarks shows a note's aliases next to its name and finds it by them", async ({
	obsidian,
}) => {
	await obsidian.createNote("Alpha.md", "---\naliases: [あるふぁ]\n---\nalpha");
	await obsidian.evaluateApp(() => {
		const instance = (
			app as unknown as {
				internalPlugins: {
					getEnabledPluginById(id: string): { addItem(item: unknown): void };
				};
			}
		).internalPlugins.getEnabledPluginById("bookmarks");
		instance.addItem({ type: "file", path: "Alpha.md", ctime: 1 });
	});
	const page = await openHomeWith(obsidian, "bk ");
	await expect.poll(() => rowLabels(page)).toEqual(["Alpha.md / あるふぁ"]);

	await page.locator(MODAL_INPUT).fill("あるふぁ");
	await expect.poll(() => rowLabels(page)).toEqual(["Alpha.md / あるふぁ"]);
	await page.locator(MODAL_INPUT).fill("zzz");
	await expect.poll(() => rowLabels(page)).toEqual([]);
});

test("Bookmarks sorts the bookmarked notes from the status bar and leaves groups in place", async ({
	obsidian,
}) => {
	await seedBookmarkTree(obsidian);
	// A file after the group, so ordering the files has to step around it.
	await obsidian.evaluateApp(() => {
		const instance = (
			app as unknown as {
				internalPlugins: {
					getEnabledPluginById(id: string): { addItem(item: unknown): void };
				};
			}
		).internalPlugins.getEnabledPluginById("bookmarks");
		instance.addItem({ type: "file", path: "Gamma.md", ctime: 1 });
	});
	const page = await openHomeWith(obsidian, "bk ");
	await chooseOption(page, "ツリー");
	await expect.poll(() => rowLabels(page)).toEqual(["Alpha.md", "Reading", "Gamma.md"]);

	// The sort button reads "default" until a key is picked. Picking the same key again reverses it.
	const sortButton = page.locator(".my-palette-suggest-modal .my-palette-status-bar__sort");
	await expect(sortButton).toHaveText("標準の順序");
	await sortButton.click();
	await menuItems(page).filter({ hasText: "名前" }).click();
	await expect(sortButton).toContainText("名前");
	await menuItems(page).filter({ hasText: "名前" }).click();
	await expect.poll(() => rowLabels(page)).toEqual(["Gamma.md", "Reading", "Alpha.md"]);
});

test("a pinned bookmark stays at the top and can be unpinned", async ({ obsidian }) => {
	await seedBookmarkTree(obsidian);
	const page = await openHomeWith(obsidian, "bk ");
	const original = ["Alpha.md", "Reading › Beta.md", "Reading › Deep › Gamma.md"];
	await expect.poll(() => rowLabels(page)).toEqual(original);

	await page.locator(MODAL_ROW).nth(2).click({ button: "right" });
	await menuItems(page).filter({ hasText: "ピン留め" }).click();
	await expect
		.poll(() => rowLabels(page))
		.toEqual(["Reading › Deep › Gamma.md", "Alpha.md", "Reading › Beta.md"]);

	await page.locator(MODAL_ROW).first().click({ button: "right" });
	await menuItems(page).filter({ hasText: "ピン留めを解除" }).click();
	await expect.poll(() => rowLabels(page)).toEqual(original);
});

test.describe("starting where the Bookmarks tree was left", () => {
	test.use({
		vaultOptions: pluginVaultOptions({
			bookmark: { view: "tree", resumeGroup: true, lastGroup: ["Reading", "Deep"] },
		}),
	});

	test("opens in the remembered group, and Escape climbs to the top", async ({ obsidian }) => {
		await seedBookmarkTree(obsidian);
		const page = await openHomeWith(obsidian, "bk ");
		await expect.poll(() => rowLabels(page)).toEqual(["Gamma.md"]);
		await expect(page.locator(MODAL_INPUT)).toHaveAttribute(
			"placeholder",
			"「Reading › Deep」の中を検索",
		);

		await page.locator(MODAL_INPUT).press("Escape");
		await expect.poll(() => rowLabels(page)).toEqual(["Alpha.md", "Reading"]);
	});

	test("remembers the group the palette was left in", async ({ obsidian }) => {
		await seedBookmarkTree(obsidian);
		const page = await openHomeWith(obsidian, "bk ");
		await expect.poll(() => rowLabels(page)).toEqual(["Gamma.md"]);
		await page.locator(MODAL_INPUT).press("Escape");
		await page.locator(MODAL_INPUT).press("ArrowDown");
		await page.locator(MODAL_INPUT).press("Enter");
		await expect.poll(() => rowLabels(page)).toEqual(["Beta.md", "Deep"]);

		await expect
			.poll(async () =>
				obsidian.evaluateApp(async (pluginId) => {
					const raw = await app.vault.adapter.read(
						`.obsidian/plugins/${pluginId}/data.json`,
					);
					return (JSON.parse(raw) as { bookmark?: { lastGroup?: string[] } }).bookmark
						?.lastGroup;
				}, PLUGIN_ID),
			)
			.toEqual(["Reading"]);
	});
});
