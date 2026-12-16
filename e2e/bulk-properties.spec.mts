import { expect, test } from "./fixtures.mts";
import {
	confirmPalette,
	MODAL_INPUT,
	MODAL_ROW,
	openPaletteWith,
	pluginVaultOptions,
} from "./support.mts";

test.use({ vaultOptions: pluginVaultOptions() });

const NOTES = ["Bulk A.md", "Bulk B.md", "Bulk C.md"];

test.beforeEach(async ({ obsidian }) => {
	await obsidian.createNote("Bulk A.md", "---\ntopic:\n  - x\n---\nbody");
	await obsidian.createNote("Bulk B.md", "---\ntopic:\n  - x\n  - y\n---\nbody");
	await obsidian.createNote("Bulk C.md", "body only");
	// Properties read the metadata cache, which fills in a moment after a note is created.
	await expect
		.poll(() =>
			obsidian.evaluateApp(
				() =>
					["Bulk A.md", "Bulk B.md", "Bulk C.md"].filter((path) => {
						const file = app.vault.getFileByPath(path);
						return file && app.metadataCache.getFileCache(file);
					}).length,
			),
		)
		.toBe(3);
	await expect
		.poll(() =>
			obsidian.evaluateApp(() => {
				const file = app.vault.getFileByPath("Bulk B.md");
				return file ? app.metadataCache.getFileCache(file)?.frontmatter?.topic : undefined;
			}),
		)
		.toEqual(["x", "y"]);
});

/** Selects the three notes in the palette and opens Properties for them from the row menu. */
async function openPropertiesForAll(obsidian: Parameters<typeof openPaletteWith>[0]) {
	const page = await openPaletteWith(obsidian, "Bulk");
	await expect(page.locator(MODAL_ROW)).toHaveCount(3);
	await page.locator(MODAL_ROW).nth(0).click();
	await page
		.locator(MODAL_ROW)
		.nth(2)
		.click({ modifiers: ["Shift"] });
	await page.locator(MODAL_ROW).nth(1).click({ button: "right" });
	await expect(page.locator(".menu .menu-item").first()).toContainText("3 件を選択中");
	await page.locator(".menu .menu-item").filter({ hasText: "プロパティを編集…" }).click();
	await expect(page.locator(".my-palette-suggest-modal")).toContainText("元: 3 件のノート");
	return page;
}

test("a value typed on the list page is added to every selected note, and the page stays", async ({
	obsidian,
}) => {
	const page = await openPropertiesForAll(obsidian);
	await page.locator(MODAL_INPUT).fill("topic");
	await expect(page.locator(MODAL_ROW).first()).toContainText("2/3 件のノート");
	await page.locator(MODAL_INPUT).press("Enter");

	// The value page opens inside the same palette: "x" is on two of the three notes, "y" on one.
	const palette = page.locator(".my-palette-suggest-modal");
	await expect(palette).toHaveCount(1);
	await expect(palette).toContainText("2/3 件のノートにある");
	await page.locator(MODAL_INPUT).fill("z");
	await page.locator(MODAL_INPUT).press("Enter");

	for (const note of NOTES) {
		await expect.poll(() => obsidian.read(note)).toContain("- z");
	}
	expect(await obsidian.read("Bulk A.md")).toContain("- x");
	expect(await obsidian.read("Bulk B.md")).toContain("- y");
	// The palette stays on the page, now showing "z" as on every note.
	await expect(palette).toHaveCount(1);
	await expect(page.locator(MODAL_ROW).first()).toContainText("z");
	await expect(page.locator(`${MODAL_ROW} .my-palette-suggestion__label`).first()).toHaveText(
		"z",
	);

	// Esc returns to the key list with the key search kept.
	await page.locator(MODAL_INPUT).press("Escape");
	await expect(page.locator(MODAL_INPUT)).toHaveValue("topic");
});

test("deleting a key needs confirmation and only touches the notes that have it", async ({
	obsidian,
}) => {
	const page = await openPropertiesForAll(obsidian);
	await page.locator(MODAL_INPUT).fill("topic");
	await expect(page.locator(MODAL_ROW)).toHaveCount(1);
	await expect(page.locator(MODAL_ROW).first()).toContainText("2/3 件のノート");
	await page.locator(MODAL_ROW).first().click({ button: "right" });
	const del = page
		.locator(".menu .menu-item")
		.filter({ hasText: "3 件のノートからプロパティを削除" });
	await del.click();
	await expect(confirmPalette(page)).toBeVisible();
	expect(await obsidian.read("Bulk A.md")).toContain("topic");

	await page.keyboard.press("Control+Enter");
	for (const note of NOTES.slice(0, 2)) {
		await expect.poll(() => obsidian.read(note)).not.toContain("topic");
	}
	expect(await obsidian.read("Bulk C.md")).toBe("body only");
});
