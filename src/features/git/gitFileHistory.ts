import type MyPalettePlugin from "src/main";
import type { GitFileResult } from "src/core/results";
import { listFileHistory } from "src/features/git/gitClient";
import { openGitFile, populateGitFileMenu } from "src/features/git/gitUi";
import { PaletteMenu } from "src/ui/paletteMenu";
import { SelectionModal, type SelectionItem } from "src/ui/selectionModal";
import { showMenuAtEvent } from "src/ui/menus";
import { searchFuzzyQuery } from "src/core/fuzzyQuery";
import { Notice } from "obsidian";
import { t } from "src/i18n";

function run(action: () => Promise<void>): void {
	void action().catch(
		(error: unknown) => new Notice(error instanceof Error ? error.message : String(error)),
	);
}

type Row = SelectionItem & { file: GitFileResult };

export function openFileHistory(plugin: MyPalettePlugin, result: GitFileResult): void {
	new FileHistoryModal(plugin, result).open();
}

class FileHistoryModal extends SelectionModal<Row> {
	private readonly controller: AbortController;

	constructor(plugin: MyPalettePlugin, result: GitFileResult) {
		const controller = new AbortController();
		const rows = listFileHistory(
			result.root,
			result.commit.hash,
			result.change.path,
			controller.signal,
		)
			.then((history) =>
				history.map(({ commit, change }) => {
					const commitResult = {
						id: `git:${commit.hash}`,
						mode: "git" as const,
						kind: "commit" as const,
						primary: commit.subject,
						secondary: `${commit.hash.slice(0, 8)} · ${commit.date.slice(0, 10)} · ${commit.author}`,
						icon: "git-commit-horizontal",
						hash: commit.hash,
						parents: commit.parents,
					};
					return {
						label: commit.subject,
						description: `${commitResult.secondary} · ${change.path}`,
						icon: commitResult.icon,
						file: {
							...result,
							id: `git-file:${commit.hash}:${change.path}`,
							primary: change.path,
							secondary: change.path,
							commit: commitResult,
							change,
						},
					};
				}),
			)
			.catch((error: unknown) => {
				if (!controller.signal.aborted)
					new Notice(error instanceof Error ? error.message : String(error));
				return [];
			});
		super(
			{
				placeholder: t("git.fileHistory.placeholder"),
				footerText: t("git.fileHistory.footer", { path: result.change.path }),
				getHotkeys: () => plugin.settings.hotkeys,
				search: async (query) =>
					searchFuzzyQuery(query, await rows, [
						(row) => row.label,
						(row) => row.description ?? "",
					]).map(({ obj }) => obj),
			},
			plugin.app,
		);
		this.controller = controller;
		this.plugin = plugin;
	}

	private readonly plugin: MyPalettePlugin;

	protected override onSelectionModalOpen(): void {
		this.clearSuggestions();
	}

	protected override onSelectionModalClose(): void {
		this.controller.abort();
	}

	protected override handlesSuggestionPreview(): boolean {
		return true;
	}
	protected override async onSuggestionPreview(row: Row): Promise<void> {
		await openGitFile(this.plugin.app, row.file, true);
	}
	protected override handlesSuggestionMiddleClick(): boolean {
		return true;
	}
	protected override async onSuggestionMiddleClick(row: Row): Promise<void> {
		const { workspace } = this.plugin.app;
		const activeLeaf = workspace.getMostRecentLeaf();
		try {
			await openGitFile(this.plugin.app, row.file, false, false);
		} catch (error) {
			new Notice(error instanceof Error ? error.message : String(error));
		} finally {
			if (this.inputEl.isConnected) {
				if (activeLeaf && workspace.getMostRecentLeaf() !== activeLeaf)
					workspace.setActiveLeaf(activeLeaf, { focus: false });
				this.inputEl.focus({ preventScroll: true });
			}
		}
	}
	protected override async onItemActivated(row: Row): Promise<void> {
		this.close();
		run(() => openGitFile(this.plugin.app, row.file));
	}
	protected override handlesSuggestionContextMenu(): boolean {
		return true;
	}
	protected override onSuggestionContextMenu(row: Row, event: MouseEvent): void {
		const menu = new PaletteMenu().enableFilter(this.plugin.app);
		populateGitFileMenu(
			menu,
			this.plugin,
			[row.file],
			(file) => {
				this.close();
				run(() => openGitFile(this.plugin.app, file));
			},
			() => this.close(),
		);
		showMenuAtEvent(menu, event);
	}
}
