import type { PaletteRoute } from "src/features/palette/PaletteSearchSession";
import type { PanelSwitch, PanelSwitchOptions } from "src/ui/panelSwitch";
import { t } from "src/i18n";

/**
 * change: や file: から開いたコミットで、一致したファイルだけに絞るかどうかのスイッチ。
 * Why: 操作の項目ではなくオプションのスイッチにする。いまどちらの表示かがひと目で分かり、
 * ほかのオプションと同じようにオン/オフを切り替えられるようにするため。
 */
export function gitMatchToggleOptions(
	onChange: (matchesOnly: boolean) => void,
): PanelSwitchOptions {
	return {
		id: "git-matches-only",
		label: t("git.files.showMatches"),
		icon: "filter",
		description: t("git.files.showMatches.description"),
		value: true,
		onChange,
	};
}

/** 一致したファイルのあるコミットを開いているときだけ出し、その表示の状態を示す。 */
export function syncGitMatchToggle(toggle: PanelSwitch | undefined, route: PaletteRoute): void {
	if (!toggle) return;
	const page = route.kind === "mode" ? route.page : undefined;
	const matched = page?.kind === "git-commit" && Boolean(page.commit.matchedPaths?.length);
	toggle.setHidden(!matched);
	if (page?.kind === "git-commit") toggle.set(page.showAll !== true);
}
