import { expect, test } from "./fixtures.mts";
import { MODAL_ROW, openPaletteWith, pluginVaultOptions } from "./support.mts";

test.use({ vaultOptions: pluginVaultOptions() });

const CANVAS = "Board.canvas";
const INSERT = "キャンバスに挿入";

interface CanvasData {
	nodes: { type: string; file?: string; x: number; y: number; width: number }[];
}

test.beforeEach(async ({ obsidian }) => {
	await obsidian.createNote("Pin A.md", "a");
	await obsidian.createNote("Pin B.md", "b");
});

/** Opens an empty canvas in a tab, so it is the most recently used tab when the palette opens. */
async function openEmptyCanvas(obsidian: Parameters<typeof openPaletteWith>[0]) {
	await obsidian.evaluateApp(
		async ({ path }) => {
			const file = await app.vault.create(path, JSON.stringify({ nodes: [], edges: [] }));
			await app.workspace.getLeaf("tab").openFile(file);
		},
		{ path: CANVAS },
	);
	await expect
		.poll(() =>
			obsidian.evaluateApp(() => app.workspace.getMostRecentLeaf()?.view.getViewType()),
		)
		.toBe("canvas");
}

/** The canvas file is written after a short delay, so callers poll this. */
async function readCanvas(obsidian: Parameters<typeof openPaletteWith>[0]): Promise<CanvasData> {
	return JSON.parse(await obsidian.read(CANVAS)) as CanvasData;
}

test("a selected note is inserted as a card into the open canvas", async ({ obsidian }) => {
	await openEmptyCanvas(obsidian);
	const page = await openPaletteWith(obsidian, "Pin A");
	await expect(page.locator(MODAL_ROW)).toHaveCount(1);
	await page.locator(MODAL_ROW).first().click({ button: "right" });
	await page.locator(".menu .menu-item").filter({ hasText: INSERT }).click();

	// The palette closes so the canvas keeps the focus.
	await expect(page.locator(".my-palette-suggest-modal")).toHaveCount(0);
	await expect.poll(async () => (await readCanvas(obsidian)).nodes).toHaveLength(1);
	const [card] = (await readCanvas(obsidian)).nodes;
	expect(card).toMatchObject({ type: "file", file: "Pin A.md" });
});

test("several selected notes are laid out side by side without overlapping", async ({
	obsidian,
}) => {
	await openEmptyCanvas(obsidian);
	const page = await openPaletteWith(obsidian, "Pin");
	await expect(page.locator(MODAL_ROW)).toHaveCount(2);
	await page.locator(MODAL_ROW).nth(0).click();
	await page
		.locator(MODAL_ROW)
		.nth(1)
		.click({ modifiers: ["Shift"] });
	await page.locator(MODAL_ROW).nth(1).click({ button: "right" });
	await page.locator(".menu .menu-item").filter({ hasText: INSERT }).click();

	await expect.poll(async () => (await readCanvas(obsidian)).nodes).toHaveLength(2);
	const { nodes } = await readCanvas(obsidian);
	expect(nodes.map(({ file }) => file).sort()).toEqual(["Pin A.md", "Pin B.md"]);
	const [left, right] = [...nodes].sort((a, b) => a.x - b.x);
	// The second card starts after the first one ends, with a gap.
	expect(right.x).toBeGreaterThan(left.x + left.width);
});

test("the insert item is not offered while no canvas is open", async ({ obsidian }) => {
	const page = await openPaletteWith(obsidian, "Pin A");
	await expect(page.locator(MODAL_ROW)).toHaveCount(1);
	await page.locator(MODAL_ROW).first().click({ button: "right" });
	await expect(page.locator(".menu .menu-item").first()).toBeVisible();
	await expect(page.locator(".menu .menu-item").filter({ hasText: INSERT })).toHaveCount(0);
});
