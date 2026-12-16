import { expect, test } from "./fixtures.mts";
import {
	MODAL_INPUT,
	MODAL_ROW,
	pluginVaultOptions,
	rowLabels,
	runPaletteCommand,
} from "./support.mts";

test.use({ vaultOptions: pluginVaultOptions() });

const NOTE = "Page Note.md";

test.beforeEach(async ({ obsidian }) => {
	await obsidian.createNote(NOTE, "---\ntags:\n  - keep\nstatus: draft\n---\nbody");
	await expect
		.poll(() =>
			obsidian.evaluateApp(() => {
				const file = app.vault.getFileByPath("Page Note.md");
				return file ? app.metadataCache.getFileCache(file)?.frontmatter?.status : undefined;
			}),
		)
		.toBe("draft");
	await obsidian.evaluateApp(async () => {
		const file = app.vault.getFileByPath("Page Note.md");
		if (file) await app.workspace.getLeaf().openFile(file);
	});
});

async function openProperties(obsidian: Parameters<typeof runPaletteCommand>[0]) {
	await runPaletteCommand(obsidian, "open-property-list");
	const page = obsidian.page;
	await page.locator(MODAL_INPUT).waitFor();
	return page;
}

async function frontmatter(obsidian: Parameters<typeof runPaletteCommand>[0]) {
	return obsidian.evaluateApp(() => {
		const file = app.vault.getFileByPath("Page Note.md");
		return file ? app.metadataCache.getFileCache(file)?.frontmatter : undefined;
	});
}

test("tags are added and removed one by one on a page that stays open", async ({ obsidian }) => {
	const page = await openProperties(obsidian);
	await page.locator(MODAL_INPUT).fill("tags");
	await page.locator(MODAL_INPUT).press("Enter");
	const palette = page.locator(".my-palette-suggest-modal");
	await expect(palette).toHaveCount(1);
	await expect(page.locator(MODAL_INPUT)).toHaveValue("");

	await page.locator(MODAL_INPUT).fill("fresh");
	await page.locator(MODAL_INPUT).press("Enter");
	// The tag writer decides the order, so only the set of tags is checked.
	await expect
		.poll(async () => [...((await frontmatter(obsidian))?.tags ?? [])].sort())
		.toEqual(["fresh", "keep"]);
	await expect(palette).toHaveCount(1);

	await page.locator(MODAL_INPUT).fill("keep");
	await expect.poll(() => rowLabels(page)).toContain("#keep");
	await page.locator(MODAL_INPUT).press("Enter");
	await expect.poll(async () => (await frontmatter(obsidian))?.tags).toEqual(["fresh"]);
	await expect(palette).toHaveCount(1);

	// Esc goes back to the key list, with the key search restored.
	await page.locator(MODAL_INPUT).press("Escape");
	await expect(page.locator(MODAL_INPUT)).toHaveValue("tags");
	await expect(palette).toHaveCount(1);
});

test("a text value starts from the current value and stays on the page after writing", async ({
	obsidian,
}) => {
	const page = await openProperties(obsidian);
	await page.locator(MODAL_INPUT).fill("status");
	await expect(page.locator(MODAL_ROW).first()).toContainText("status");
	await page.locator(MODAL_INPUT).press("Enter");
	await expect(page.locator(MODAL_INPUT)).toHaveValue("draft");

	await page.locator(MODAL_INPUT).fill("final");
	await page.locator(MODAL_INPUT).press("Enter");
	await expect.poll(async () => (await frontmatter(obsidian))?.status).toBe("final");
	await expect(page.locator(".my-palette-suggest-modal")).toHaveCount(1);
	await expect(page.locator(MODAL_ROW).first()).toContainText("final");
});

test("a new key chooses its kind on a page, then writes on the value page", async ({
	obsidian,
}) => {
	const page = await openProperties(obsidian);
	await page.locator(MODAL_INPUT).fill("brandnewkey");
	await page.locator(MODAL_INPUT).press("Enter");
	await expect.poll(() => rowLabels(page)).toContain("数値");
	await page.locator(MODAL_INPUT).fill("数値");
	await page.locator(MODAL_INPUT).press("Enter");
	await page.locator(MODAL_INPUT).fill("42");
	await page.locator(MODAL_INPUT).press("Enter");
	await expect.poll(async () => (await frontmatter(obsidian))?.brandnewkey).toBe(42);
	await expect(page.locator(".my-palette-suggest-modal")).toHaveCount(1);
});
