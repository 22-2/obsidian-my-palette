import { expect, test } from "./fixtures.mts";
import {
	closePalette,
	menuItems,
	MODAL_INPUT,
	MODAL_ROW,
	openPaletteWith,
	pluginVaultOptions,
	runPaletteCommand,
	t,
	waitForResolvedLinks,
} from "./support.mts";

test.use({ vaultOptions: pluginVaultOptions() });

test.beforeEach(async ({ obsidian }) => {
	await obsidian.createNote("Alpha plan.md", "# Alpha");
	await obsidian.createNote("Beta notes.md", "# Beta");
});

test("a committed search shows up in the history and restores its input", async ({ obsidian }) => {
	const page = await openPaletteWith(obsidian, "alpha");
	await expect(page.locator(MODAL_ROW).first()).toContainText("Alpha plan");
	// History is committed once the result list takes focus, not while typing.
	await page.locator(MODAL_ROW).first().click({ button: "right" });
	await page.keyboard.press("Escape");
	await closePalette(page);

	await runPaletteCommand(obsidian, "open-note-list");
	await page.locator(MODAL_INPUT).waitFor();
	await page.keyboard.press("Control+r");
	const history = page.locator(".my-palette-history-suggest");
	await expect(history).not.toHaveClass(/is-hidden/);
	await expect(history).toContainText("alpha");
	await history.getByText("alpha").first().click();
	await expect(page.locator(MODAL_INPUT)).toHaveValue("alpha");
});

test("right click offers the open actions", async ({ obsidian }) => {
	const page = await openPaletteWith(obsidian, "alpha");
	await page.locator(MODAL_ROW).first().click({ button: "right" });
	await expect(
		menuItems(page).filter({ hasText: new RegExp(`^${t("menu.open")}$`) }),
	).toBeVisible();
	await expect(menuItems(page).filter({ hasText: t("menu.openInBackground") })).toBeVisible();
	await expect(menuItems(page).filter({ hasText: t("menu.openSideBySide") })).toBeVisible();
});

test("pressing a result row closes the open result menu", async ({ obsidian }) => {
	const page = await openPaletteWith(obsidian, "");
	const rows = page.locator(MODAL_ROW);
	await expect(rows).toHaveCount(2);
	// Row presses stop propagation, so Obsidian's own outside-click dismissal never sees them.
	for (const index of [1, 0]) {
		await rows.first().click({ button: "right" });
		await expect(page.locator(".menu")).toHaveCount(1);
		await rows.nth(index).click();
		await expect(page.locator(".menu")).toHaveCount(0);
	}
});

test("moves the current modal search into a fresh sidebar pane", async ({ obsidian }) => {
	await runPaletteCommand(obsidian, "open-sidebar-palette");
	const page = obsidian.page;
	const sidebarInputs = page.locator(".my-palette-view .prompt-input");
	await sidebarInputs.first().fill("beta");
	await openPaletteWith(obsidian, "alpha");
	await expect(
		page.locator(".my-palette-suggest-modal .my-palette-options-button svg"),
	).toHaveClass(/lucide-settings-2/);
	await expect(
		page.locator(".my-palette-suggest-modal .my-palette-history-button svg"),
	).toHaveClass(/lucide-history/);
	await page.locator(".my-palette-suggest-modal .my-palette-options-button").click();
	await expect(menuItems(page)).toHaveText([
		t("menu.foldKana"),
		t("palette.ignored.label"),
		t("menu.openableFilesOnly"),
		t("menu.moveToRightSidebar"),
		t("menu.moveToCenter"),
		t("savedSearches.save"),
		t("menu.openPluginSettings"),
		t("menu.help"),
		t("palette.control.clearHistory"),
	]);
	await menuItems(page)
		.filter({ hasText: new RegExp(`^${t("menu.moveToRightSidebar")}$`) })
		.click();
	await expect(page.locator(MODAL_INPUT)).toHaveCount(0);
	await expect(sidebarInputs).toHaveCount(2);
	await expect(sidebarInputs.first()).toHaveValue("beta");
	await expect(sidebarInputs.last()).toHaveValue("alpha");
	await expect(sidebarInputs.last()).toBeFocused();
	await expect(page.locator(".my-palette-view").last()).toContainText("Alpha plan");
	await page.locator(".my-palette-view .my-palette-options-button").last().click();
	await expect(
		menuItems(page).filter({ hasText: new RegExp(`^${t("menu.moveToRightSidebar")}$`) }),
	).toHaveCount(0);
});

test("moves the current modal search into a central tab", async ({ obsidian }) => {
	const page = await openPaletteWith(obsidian, "alpha");
	await page.locator(".my-palette-suggest-modal .my-palette-options-button").click();
	await menuItems(page)
		.filter({ hasText: t("menu.moveToCenter") })
		.click();
	await expect(page.locator(MODAL_INPUT)).toHaveCount(0);
	const center = page.locator(".workspace-split.mod-root .my-palette-view");
	await expect(center.locator(".prompt-input")).toHaveValue("alpha");
	await expect(center.locator(".suggestion-item")).toContainText("Alpha plan");
});

test("the highlight option is not offered in the palette and works in a selector", async ({
	obsidian,
}) => {
	const page = await openPaletteWith(obsidian, "alpha");
	const highlight = () =>
		page
			.locator(".menu .menu-item")
			.filter({ hasText: new RegExp(`^${t("menu.highlightSearchMatches")}$`) });
	await page.locator(".my-palette-suggest-modal .my-palette-options-button").click();
	await expect(highlight()).toHaveCount(0);
	await page.keyboard.press("Escape");
	await closePalette(page);

	await obsidian.createNote("Source.md", "text");
	await obsidian.open("Source.md");
	await runPaletteCommand(obsidian, "open-folder-move-selector");
	await page.locator(".my-palette-suggest-modal .my-palette-options-button").click();
	await expect(highlight()).toHaveCount(1);
	await highlight().click();
	await expect(page.locator(".my-palette-suggest-modal")).toHaveClass(
		/my-palette-highlight-disabled/,
	);
	await highlight().click();
	await expect(page.locator(".my-palette-suggest-modal")).not.toHaveClass(
		/my-palette-highlight-disabled/,
	);
});

test("moving a link search preserves its fixed mode and source note", async ({ obsidian }) => {
	await obsidian.createNote("Source.md", "[[Alpha plan]]");
	await waitForResolvedLinks(obsidian, { "Source.md": ["Alpha plan.md"] });
	await obsidian.open("Source.md");
	await runPaletteCommand(obsidian, "open-outgoing-link-list");
	const page = obsidian.page;
	await page.locator(MODAL_INPUT).fill("alpha");
	await expect(page.locator(MODAL_ROW).first()).toContainText("Alpha plan");
	await page.locator(".my-palette-suggest-modal .my-palette-options-button").click();
	await menuItems(page)
		.filter({ hasText: new RegExp(`^${t("menu.moveToRightSidebar")}$`) })
		.click();
	await expect(page.locator(MODAL_INPUT)).toHaveCount(0);
	await expect(page.locator(".my-palette-view .prompt-input")).toHaveValue("alpha");
	await expect(page.locator(".my-palette-view")).toHaveAttribute("data-mode", "link");
	await expect(page.locator(".my-palette-view .suggestion-item")).toContainText("Alpha plan");
});

test("middle click opens a background tab and keeps the current note", async ({ obsidian }) => {
	await obsidian.open("Beta notes.md");
	const page = await openPaletteWith(obsidian, "alpha");
	// Wait for the filtered row: clicking while the list still shows an earlier
	// query would hit a row that is about to be replaced.
	await expect(page.locator(MODAL_ROW).first()).toContainText("Alpha plan");
	await page.locator(MODAL_ROW).first().click({ button: "middle" });
	await expect
		.poll(async () =>
			(await obsidian.allTabs())
				.filter((tab) => tab.viewType === "markdown")
				.map((tab) => tab.filePath)
				.sort(),
		)
		.toEqual(["Alpha plan.md", "Beta notes.md"]);
	expect((await obsidian.activeTab())?.filePath).toBe("Beta notes.md");
});
