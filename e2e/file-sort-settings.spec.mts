import { expect, test } from "./fixtures.mts";
import { PLUGIN_ID, pluginVaultOptions, t } from "./support.mts";

test.use({ vaultOptions: pluginVaultOptions() });

test("名前順と prior の方向を設定できます", async ({ obsidian }) => {
	const settings = await obsidian.openSettings(PLUGIN_ID, {
		subPage: t("settings.fileSearch.name"),
	});
	const control = settings.locator(".my-palette-sort-priorities-setting");
	const lists = control.locator(".my-palette-sort-priorities__list");
	const enabled = lists.nth(0);
	const disabled = lists.nth(1);
	const direction = control.getByLabel(t("settings.sort.direction"));
	await expect(direction).toBeHidden();
	await expect(disabled.getByRole("option", { name: "@prior ↑" })).toHaveCount(0);
	await expect(disabled.getByRole("option", { name: "アルファベット順 ↑" })).toHaveCount(1);
	await disabled.getByRole("option", { name: "アルファベット順 ↑" }).click();
	await control.getByRole("button", { name: t("settings.sort.enableAria") }).click();
	await enabled.getByRole("option", { name: "アルファベット順 ↑" }).click();
	await direction.selectOption("desc");
	await expect(enabled.getByRole("option", { name: "アルファベット順 ↓" })).toBeVisible();
	await enabled.getByRole("option", { name: "@prior ↓" }).click();
	await direction.selectOption("asc");
	await expect(enabled.getByRole("option", { name: "@prior ↑" })).toBeVisible();
	await expect(disabled.getByRole("option", { name: "@prior ↑" })).toHaveCount(0);
	const state = control.locator(".my-palette-sort-priorities__state select").first();
	await state.selectOption("input");
	await state.selectOption("blank");
	await expect(enabled.getByRole("option", { name: "アルファベット順 ↓" })).toBeVisible();
	await expect(enabled.getByRole("option", { name: "@prior ↑" })).toBeVisible();
});
