import { type App } from "obsidian";
import type { CommandResult } from "src/core/results";
import type { PaletteProvider, PaletteSearchRequest } from "src/core/PaletteProvider";
import { type Command, sortCommandMatches } from "src/features/search/command/commandSorting";
import { searchFuzzyQuery } from "src/core/fuzzyQuery";
import { ICONS } from "src/core/icons";
import { getCommands } from "src/platform/obsidianInternals";
import type { FileUsageScoreSource } from "src/features/search/file/fileUsageHistory";

export class CommandProvider implements PaletteProvider<CommandResult> {
	constructor(
		private readonly app: App,
		private readonly recents: () => string[],
		private readonly usage?: FileUsageScoreSource,
	) {}
	getCommands(): Command[] {
		return getCommands(this.app);
	}
	async search({ query }: PaletteSearchRequest): Promise<CommandResult[]> {
		const commands = this.getCommands();
		const recent = new Map(this.recents().map((id, index) => [id, index]));
		const scores = this.usage?.getScores() ?? new Map<string, number>();
		const activity = new Map(
			commands.map(({ id }) => {
				const index = recent.get(id);
				return [
					id,
					Math.log1p(scores.get(id) ?? 0) + (index === undefined ? 0 : 0.5 / (1 + index)),
				] as const;
			}),
		);
		const matched = query
			? sortCommandMatches(
					searchFuzzyQuery(query, commands, [
						(command) => command.name,
						(command) => command.id,
					]).map((match) => ({
						command: match.obj,
						fuzzyScore: match.score,
					})),
					query,
					activity,
				)
			: commands;
		const ordered = query
			? matched
			: matched.sort(
					(a, b) =>
						(activity.get(b.id) ?? 0) - (activity.get(a.id) ?? 0) ||
						a.name.localeCompare(b.name),
				);
		return ordered.map((command) => ({
			id: command.id,
			mode: "command",
			primary: command.name,
			secondary: command.id,
			icon: ICONS.command,
			commandId: command.id,
		}));
	}
}
