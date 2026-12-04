import { Window } from "happy-dom";
import { afterEach, expect, it, vi } from "vitest";
import { PaletteHistoryControls } from "src/ui/PaletteHistoryControls";
import { installObsidianDom } from "src/ui/testing/obsidianDom";
import { createSelectorPlugin } from "src/ui/testing/selectorPlugin";

vi.mock("obsidian", () => import("src/ui/testing/obsidianDom"));

afterEach(() => vi.unstubAllGlobals());

it("別ウィンドウの検索履歴を Escape と外側のクリックで閉じる", () => {
	const main = new Window();
	const popout = new Window();
	for (const name of [
		"document",
		"Element",
		"HTMLElement",
		"Node",
		"Event",
		"MouseEvent",
		"KeyboardEvent",
	] as const)
		vi.stubGlobal(name, popout[name]);
	vi.stubGlobal("window", popout);
	installObsidianDom();
	const host = (popout.document.body as unknown as HTMLElement).createDiv();
	const input = host.createEl("input");
	const controls = new PaletteHistoryControls({
		plugin: createSelectorPlugin(),
		openSettings: () => {},
		surface: "palette",
		historyCategories: ["file"],
		inputEl: input,
		containerEl: host,
		hostEl: host,
		getContext: () => ({ query: "", category: "file", includeIgnored: false }),
		apply: () => {},
	});
	vi.stubGlobal("Node", main.Node);
	vi.stubGlobal("document", main.document);
	vi.stubGlobal("window", main);
	const button = host.querySelector<HTMLButtonElement>(".my-palette-history-button")!;
	const suggest = host.querySelector<HTMLElement>(".my-palette-history-suggest")!;
	button.click();
	expect(suggest.classList.contains("is-hidden")).toBe(false);
	input.dispatchEvent(
		new popout.KeyboardEvent("keydown", { key: "Escape", bubbles: true }) as unknown as Event,
	);
	expect(suggest.classList.contains("is-hidden")).toBe(true);
	button.click();
	expect(suggest.classList.contains("is-hidden")).toBe(false);
	popout.document.body.dispatchEvent(new popout.MouseEvent("mousedown", { bubbles: true }));
	expect(suggest.classList.contains("is-hidden")).toBe(true);
	controls.destroy();
});
