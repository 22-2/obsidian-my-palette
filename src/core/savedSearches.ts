import { PALETTE_MODES } from "src/core/modes";
import { PALETTE_SORT_KEYS, type PaletteSort } from "src/core/paletteSorting";
import { isAuditKind, type AuditKind, type PaletteModeId } from "src/core/results";

export interface SavedSearchState {
	modeId: PaletteModeId;
	query: string;
	includeIgnored: boolean;
	sorting?: PaletteSort;
	auditKind?: AuditKind;
}

export interface SavedSearch extends SavedSearchState {
	id: string;
	name: string;
}

function normalizeSort(value: unknown): PaletteSort | undefined {
	if (!value || typeof value !== "object") return;
	const { key, desc } = value as Record<string, unknown>;
	const sortKey = PALETTE_SORT_KEYS.find((candidate) => candidate === key);
	if (sortKey && typeof desc === "boolean") return { key: sortKey, desc };
}

export function normalizeSavedSearches(value: unknown): SavedSearch[] {
	if (!Array.isArray(value)) return [];
	const entries: SavedSearch[] = [];
	const ids = new Set<string>();
	for (const raw of value as unknown[]) {
		if (!raw || typeof raw !== "object") continue;
		const { id, name, modeId, query, includeIgnored, sorting, auditKind } = raw as Record<
			string,
			unknown
		>;
		const mode = PALETTE_MODES.find(({ id }) => id === modeId)?.id;
		if (
			typeof id !== "string" ||
			!id ||
			ids.has(id) ||
			typeof name !== "string" ||
			!name.trim() ||
			!mode ||
			typeof query !== "string"
		)
			continue;
		ids.add(id);
		entries.push({
			id,
			name: name.trim(),
			modeId: mode,
			query,
			includeIgnored: includeIgnored === true,
			sorting: normalizeSort(sorting),
			auditKind: mode === "audit" && isAuditKind(auditKind) ? auditKind : undefined,
		});
	}
	return entries;
}
