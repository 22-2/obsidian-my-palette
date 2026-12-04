import type MyPalettePlugin from "src/main";
import type { GitFileResult } from "src/core/results";
import { listFileHistory } from "src/features/git/gitClient";
import { openGitFile, populateGitFileMenu } from "src/features/git/gitUi";
import { PaletteMenu } from "src/ui/paletteMenu";
import { openSelectionModal, type SelectionItem } from "src/ui/selectionModal";
import { showMenuAtEvent } from "src/ui/menus";
import { searchFuzzyQuery } from "src/core/fuzzyQuery";
import { Notice } from "obsidian";
import { t } from "src/i18n";

function run(action: () => Promise<void>): void {
	void action().catch(
		(error: unknown) => new Notice(error instanceof Error ? error.message : String(error)),
	);
}

export async function openFileHistory(
	plugin: MyPalettePlugin,
	result: GitFileResult,
): Promise<void> {
	const history = await listFileHistory(result.root, result.commit.hash, result.change.path);
	type Row = SelectionItem & { file: GitFileResult };
	const rows: Row[] = history.map(({ commit, change }) => {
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
	});
	openSelectionModal<Row>(
		{
			placeholder: t("git.fileHistory.placeholder"),
			footerText: t("git.fileHistory.footer", { path: result.change.path }),
			getHotkeys: () => plugin.settings.hotkeys,
			search: (query) =>
				searchFuzzyQuery(query, rows, [
					(row) => row.label,
					(row) => row.description ?? "",
				]).map(({ obj }) => obj),
		},
		plugin.app,
		(row) => run(() => openGitFile(plugin.app, row.file)),
		(row, event, close) => {
			const menu = new PaletteMenu().enableFilter(plugin.app);
			populateGitFileMenu(
				menu,
				plugin,
				[row.file],
				(file) => {
					close();
					run(() => openGitFile(plugin.app, file));
				},
				close,
			);
			showMenuAtEvent(menu, event);
		},
		(row) => openGitFile(plugin.app, row.file, true),
	);
}
