import { expect, test } from "./fixtures.mts";
import {
	closePalette,
	flipOption,
	IGNORED_OPTION,
	menuItems,
	MODAL_INPUT,
	MODAL_ROW,
	openPaletteWith,
	PLUGIN_ID,
	pluginVaultOptions,
	runPaletteCommand,
	t,
} from "./support.mts";

test.use({ vaultOptions: pluginVaultOptions() });

test("a named search reruns in the same palette and can be renamed and removed", async ({
	obsidian,
}) => {
	await obsidian.createNote("Alpha one.md", "# First");
	const page = await openPaletteWith(obsidian, "alpha");
	await expect(page.locator(MODAL_ROW).first()).toContainText("Alpha one");
	await flipOption(page, IGNORED_OPTION);
	await page.locator(".my-palette-suggest-modal .my-palette-options-button").click();
	await menuItems(page)
		.filter({ hasText: t("savedSearches.save") })
		.click();
	const name = page.getByPlaceholder(t("savedSearches.name"));
	await name.fill("Project notes");
	await name.press("Enter");
	await expect(name).toHaveCount(0);
	await expect
		.poll(
			async () =>
				(await obsidian.pluginSettings<{ savedSearches?: unknown[] }>(PLUGIN_ID))
					.savedSearches,
		)
		.toMatchObject([
			{ name: "Project notes", modeId: "notes", query: "alpha", includeIgnored: true },
		]);
	await closePalette(page);

	await obsidian.createNote("Alpha two.md", "# Second");
	await runPaletteCommand(obsidian, "open-home");
	const input = page.locator(MODAL_INPUT);
	// The Home command initially resumes the notes search we just closed.
	await expect(input).toHaveValue("alpha");
	await input.press("Escape");
	await input.fill("ss");
	await page
		.locator(MODAL_ROW)
		.filter({ hasText: t("savedSearches.title") })
		.dblclick();
	const saved = page.locator(MODAL_ROW).filter({ hasText: "Project notes" });
	await saved.click({ button: "right" });
	await menuItems(page)
		.filter({ hasText: t("menu.rename") })
		.click();
	await name.fill("Project alpha");
	await name.press("Enter");
	const renamed = page.locator(MODAL_ROW).filter({ hasText: "Project alpha" });
	await renamed.dblclick();
	await expect(input).toHaveValue("alpha");
	await expect(page.locator(MODAL_ROW)).toHaveCount(2);
	await expect(page.locator(MODAL_ROW).filter({ hasText: "Alpha two" })).toBeVisible();

	await input.press("Escape");
	await input.fill("ss ");
	await renamed.click({ button: "right" });
	await menuItems(page)
		.filter({ hasText: t("savedSearches.remove") })
		.click();
	await expect(renamed).toHaveCount(0);
	await expect
		.poll(
			async () =>
				(await obsidian.pluginSettings<{ savedSearches: unknown[] }>(PLUGIN_ID))
					.savedSearches,
		)
		.toEqual([]);
});

test.describe("a search already in plugin data", () => {
	test.use({
		vaultOptions: pluginVaultOptions({
			modes: { notes: { alias: "note" } },
			savedSearches: [
				{
					id: "seed",
					name: "Drafts",
					modeId: "notes",
					query: "draft",
					includeIgnored: false,
					tableSorting: [{ id: "name", desc: true }],
				},
			],
		}),
	});

	test("restores the saved table sort after loading plugin data", async ({ obsidian }) => {
		await obsidian.createNote("Draft A.md", "# A");
		await obsidian.createNote("Draft B.md", "# B");
		await runPaletteCommand(obsidian, "open-table-palette");
		const palette = obsidian.page.locator(".my-palette-view");
		const input = palette.locator(".prompt-input");
		await input.fill("ss ");
		await palette.locator(".suggestion-item").filter({ hasText: "Drafts" }).dblclick();
		await expect(input).toHaveValue("draft");
		await expect(palette.locator(".suggestion-item").first()).toContainText("Draft B");
	});
});
