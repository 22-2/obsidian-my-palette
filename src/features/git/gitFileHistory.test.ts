import { Window } from "happy-dom";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import type MyPalettePlugin from "src/main";
import type { GitFileResult } from "src/core/results";
import type { GitChange, GitCommit } from "src/features/git/gitClient";
import { listFileHistory } from "src/features/git/gitClient";
import { openFileHistory } from "src/features/git/gitFileHistory";
import { installObsidianDom } from "src/ui/testing/obsidianDom";
import { createSelectorPlugin } from "src/ui/testing/selectorPlugin";

vi.mock("obsidian", () => import("src/ui/testing/obsidianDom"));
vi.mock("src/features/git/gitClient", () => ({ listFileHistory: vi.fn() }));
vi.mock("src/features/git/gitUi", () => ({ openGitFile: vi.fn(), populateGitFileMenu: vi.fn() }));

beforeEach(() => {
	const dom = new Window();
	for (const name of [
		"document",
		"Element",
		"HTMLElement",
		"Node",
		"Event",
		"MouseEvent",
		"KeyboardEvent",
	] as const)
		vi.stubGlobal(name, dom[name]);
	vi.stubGlobal("window", dom);
	installObsidianDom();
});
afterEach(() => {
	vi.clearAllMocks();
	vi.unstubAllGlobals();
});

function pendingHistory() {
	let resolve!: (value: { commit: GitCommit; change: GitChange }[]) => void;
	const pending = new Promise<{ commit: GitCommit; change: GitChange }[]>((done) => {
		resolve = done;
	});
	vi.mocked(listFileHistory).mockReturnValue(pending);
	const plugin = createSelectorPlugin() as unknown as MyPalettePlugin;
	const file = {
		root: "repo",
		commit: { hash: "abc" },
		change: { path: "note.md" },
	} as GitFileResult;
	openFileHistory(plugin, file);
	return { resolve, signal: vi.mocked(listFileHistory).mock.calls.at(-1)![3]! };
}

it("履歴を待たずに読み込み中を表示し、読み込み中の入力で結果を絞る", async () => {
	const { resolve } = pendingHistory();
	expect(document.querySelector(".my-palette-loading")).not.toBeNull();
	const input = document.querySelector<HTMLInputElement>(".prompt-input")!;
	input.value = "second";
	input.dispatchEvent(new Event("input", { bubbles: true }));
	const make = (subject: string) => ({
		commit: { hash: subject, parents: [], date: "2026-01-01", author: "A", subject },
		change: { status: "M", path: "note.md" },
	});
	resolve([make("first"), make("second")]);
	await vi.waitFor(() => expect(document.querySelectorAll(".suggestion-item")).toHaveLength(1));
	expect(document.querySelector(".suggestion-item")?.textContent).toContain("second");
	expect(document.querySelector(".my-palette-loading")).toBeNull();
});

it("読み込み中に閉じると Git の処理を中止する", () => {
	const { signal } = pendingHistory();
	document
		.querySelector<HTMLInputElement>(".prompt-input")!
		.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true }));
	expect(signal.aborted).toBe(true);
});
