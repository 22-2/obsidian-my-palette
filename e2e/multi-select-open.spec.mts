import { expect, test } from "./fixtures.mts";
import { MODAL_ROW, openPaletteWith, pluginVaultOptions } from "./support.mts";

test.use({ vaultOptions: pluginVaultOptions() });

test.beforeEach(async ({ obsidian }) => {
	await obsidian.createNote("Open A.md", "a");
	await obsidian.createNote("Open B.md", "b");
	await obsidian.createNote("Open C.md", "c");
});

/** The notes shown in the tabs of the main area, in tab order. */
function openedNotes(obsidian: Parameters<typeof openPaletteWith>[0]) {
	return obsidian.evaluateApp(() => {
		const paths: string[] = [];
		app.workspace.iterateRootLeaves((leaf) => {
			const path = (leaf.view as { file?: { path: string } }).file?.path;
			if (path) paths.push(path);
		});
		return paths;
	});
}

test("Open in the multi-select menu opens every selected note in its own tab", async ({
	obsidian,
}) => {
	const page = await openPaletteWith(obsidian, "Open");
	await expect(page.locator(MODAL_ROW)).toHaveCount(3);
	await page.locator(MODAL_ROW).nth(0).click();
	await page
		.locator(MODAL_ROW)
		.nth(2)
		.click({ modifiers: ["Shift"] });
	await page.locator(MODAL_ROW).nth(1).click({ button: "right" });
	await expect(page.locator(".menu .menu-item").first()).toContainText("3 件を選択中");
	await page
		.locator(".menu .menu-item")
		.filter({ has: page.locator(".menu-item-title", { hasText: /^開く$/ }) })
		.click();

	await expect(page.locator(".my-palette-suggest-modal")).toHaveCount(0);
	await expect
		.poll(async () => (await openedNotes(obsidian)).sort())
		.toEqual(["Open A.md", "Open B.md", "Open C.md"]);
});
