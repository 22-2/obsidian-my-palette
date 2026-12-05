import type { PaletteMenu } from "src/ui/paletteMenu";
import type { PaletteSearchSession } from "src/features/palette/PaletteSearchSession";
import { t } from "src/i18n";

/** change: から開いたコミットでは、ヒットと全ファイルの表示を切り替える。 */
export function addGitMatchViewAction(
	menu: PaletteMenu,
	session: PaletteSearchSession,
	refresh: () => void,
): void {
	const route = session.current.route;
	if (
		route.kind !== "mode" ||
		route.page?.kind !== "git-commit" ||
		!route.page.commit.matchedPaths?.length
	)
		return;
	const showAll = route.page.showAll === true;
	menu.addItem((item) =>
		item
			.setTitle(t(showAll ? "git.files.showMatches" : "git.files.showAll"))
			.setIcon("files")
			.onClick(() => {
				session.setGitShowAll(!showAll);
				refresh();
			}),
	);
}
