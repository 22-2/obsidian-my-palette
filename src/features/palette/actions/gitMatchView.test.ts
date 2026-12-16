import { describe, expect, it, vi } from "vitest";
import type { GitCommitResult } from "src/core/results";
import type { PaletteRoute } from "src/features/palette/PaletteSearchSession";
import { PanelSwitch } from "src/ui/panelSwitch";
import {
	gitMatchToggleOptions,
	syncGitMatchToggle,
} from "src/features/palette/actions/gitMatchView";

vi.mock("src/i18n", () => ({ t: (key: string) => key }));

function commitRoute(matchedPaths: string[] | undefined, showAll?: boolean): PaletteRoute {
	const commit = { hash: "a".repeat(40), matchedPaths } as GitCommitResult;
	return {
		kind: "mode",
		modeId: "git",
		page: { kind: "git-commit", commit, showAll },
	};
}

describe("syncGitMatchToggle", () => {
	it("一致したファイルのあるコミットだけで出し、表示の状態を示す", () => {
		const toggle = new PanelSwitch(gitMatchToggleOptions(() => {}));
		syncGitMatchToggle(toggle, commitRoute(["a.md"], true));
		expect(toggle.isHidden).toBe(false);
		expect(toggle.value).toBe(false);
		syncGitMatchToggle(toggle, commitRoute(["a.md"]));
		expect(toggle.value).toBe(true);
		syncGitMatchToggle(toggle, commitRoute(undefined));
		expect(toggle.isHidden).toBe(true);
		syncGitMatchToggle(toggle, { kind: "home" });
		expect(toggle.isHidden).toBe(true);
	});

	it("切り替えると、一致したファイルだけにするかどうかを知らせる", () => {
		const onChange = vi.fn();
		const toggle = new PanelSwitch(gitMatchToggleOptions(onChange));
		toggle.flip();
		expect(onChange).toHaveBeenCalledWith(false);
	});
});
