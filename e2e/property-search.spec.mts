import { expect, test } from "./fixtures.mts";
import { MODAL_INPUT, MODAL_ROW, openPaletteWith, pluginVaultOptions } from "./support.mts";

test.use({ vaultOptions: pluginVaultOptions() });

test.beforeEach(async ({ obsidian }) => {
	await obsidian.createNote("Done.md", "---\ntitle: x\nstatus: done\n---\nbody");
	await obsidian.createNote("Wip.md", "---\nstatus: wip\n---\nbody");
	await expect
		.poll(() =>
			obsidian.evaluateApp(
				() =>
					app.metadataCache.getFileCache(app.vault.getFileByPath("Done.md")!)
						?.frontmatter,
			),
		)
		.toMatchObject({ status: "done" });
});

test("[ は [] になり、プロパティの条件で絞り込んで一致したプロパティを出す", async ({
	obsidian,
}) => {
	const page = await openPaletteWith(obsidian, "");
	const input = page.locator(MODAL_INPUT);
	await input.pressSequentially("[");
	await expect(input).toHaveValue("[]");
	await input.pressSequentially("status:done");
	await expect(input).toHaveValue("[status:done]");
	await expect(page.locator(MODAL_ROW)).toHaveCount(1);
	await expect(page.locator(MODAL_ROW).first()).toContainText("Done");
	await expect(page.locator(`${MODAL_ROW} .my-palette-suggestion__tag`)).toHaveText([
		"status: done",
	]);
});

test("Enter で開くと、本体の仕組みでプロパティ欄の一致した行にフォーカスする", async ({
	obsidian,
}) => {
	const page = await openPaletteWith(obsidian, "[status:done]");
	await expect(page.locator(MODAL_ROW)).toHaveCount(1);
	await page.locator(MODAL_INPUT).press("Enter");
	await expect(page.locator(MODAL_ROW)).toHaveCount(0);
	await expect
		.poll(() =>
			page.evaluate(
				() =>
					document.activeElement?.closest<HTMLElement>(".metadata-property")?.dataset
						.propertyKey ?? null,
			),
		)
		.toBe("status");
});

test("右矢印のプレビューでは、ノートを開いても入力欄のフォーカスを保つ", async ({ obsidian }) => {
	const page = await openPaletteWith(obsidian, "[status:done]");
	await expect(page.locator(MODAL_ROW)).toHaveCount(1);
	await page.locator(MODAL_INPUT).press("ArrowRight");
	await expect
		.poll(() => obsidian.evaluateApp(() => app.workspace.getActiveFile()?.path ?? null))
		.toBe("Done.md");
	await page.waitForTimeout(300);
	await expect(page.locator(MODAL_INPUT)).toBeFocused();
});
