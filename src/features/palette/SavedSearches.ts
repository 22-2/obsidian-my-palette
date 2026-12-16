import type { PaletteProvider, PaletteSearchRequest } from "src/core/PaletteProvider";
import { searchFuzzyQuery } from "src/core/fuzzyQuery";
import { getPaletteMode } from "src/core/modes";
import type { SavedSearchResult } from "src/core/results";
import type { SavedSearch, SavedSearchState } from "src/core/savedSearches";
import type MyPalettePlugin from "src/main";

export class SavedSearches implements PaletteProvider<SavedSearchResult> {
	private pending = Promise.resolve();
	private readonly listeners = new Set<() => void>();

	constructor(private readonly plugin: Pick<MyPalettePlugin, "settings" | "saveSettings">) {}

	async search({ query }: PaletteSearchRequest): Promise<SavedSearchResult[]> {
		return searchFuzzyQuery(query, this.plugin.settings.savedSearches, [
			(search) => search.name,
			(search) => search.query,
		]).map(({ obj: search }) => {
			const mode = getPaletteMode(search.modeId);
			return {
				id: `saved-search:${search.id}`,
				mode: "saved-search",
				search,
				primary: search.name,
				secondary: [mode.title, search.query].filter(Boolean).join(" · "),
				icon: mode.icon,
			};
		});
	}

	subscribe(listener: () => void): () => void {
		this.listeners.add(listener);
		return () => this.listeners.delete(listener);
	}

	add(name: string, state: SavedSearchState): Promise<void> {
		const entry = { ...state, id: crypto.randomUUID(), name };
		return this.change((entries) => [entry, ...entries]);
	}

	rename(id: string, name: string): Promise<void> {
		return this.change((entries) =>
			entries.map((entry) => (entry.id === id ? { ...entry, name } : entry)),
		);
	}

	remove(id: string): Promise<void> {
		return this.change((entries) => entries.filter((entry) => entry.id !== id));
	}

	private change(update: (entries: SavedSearch[]) => SavedSearch[]): Promise<void> {
		// Why: 複数のパレットから同時に操作されても、先の保存結果を次の操作に引き継ぐ。
		const operation = this.pending.then(async () => {
			const { settings } = this.plugin;
			const previous = settings.savedSearches;
			settings.savedSearches = update(previous);
			try {
				await this.plugin.saveSettings();
			} catch (error) {
				settings.savedSearches = previous;
				throw error;
			}
			for (const listener of this.listeners) listener();
		});
		this.pending = operation.catch(() => {});
		return operation;
	}
}
