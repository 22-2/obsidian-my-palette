import { PALETTE_MODES } from "src/core/modes";
import { PALETTE_SORT_KEYS, type PaletteSort } from "src/core/paletteSorting";
import { isAuditKind, usesSourceNote, type AuditKind, type PaletteModeId } from "src/core/results";
import type { SortingState } from "@tanstack/table-core";

export interface SavedSearchState {
	modeId: Exclude<PaletteModeId, "saved-searches">;
	query: string;
	includeIgnored: boolean;
	sorting?: PaletteSort;
	tableSorting?: SortingState;
	auditKind?: AuditKind;
	sourcePaths?: readonly string[];
}

export interface SavedSearch extends SavedSearchState {
	id: string;
	name: string;
}

function normalizeTableSorting(value: unknown): SortingState | undefined {
	if (!Array.isArray(value)) return;
	return (value as unknown[]).flatMap((sort) => {
		if (!sort || typeof sort !== "object") return [];
		const { id, desc } = sort as Record<string, unknown>;
		return typeof id === "string" && typeof desc === "boolean" ? [{ id, desc }] : [];
	});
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
		const {
			id,
			name,
			modeId,
			query,
			includeIgnored,
			sorting,
			tableSorting,
			auditKind,
			sourcePaths,
		} = raw as Record<string, unknown>;
		const definition = PALETTE_MODES.find(({ id }) => id === modeId);
		if (
			typeof id !== "string" ||
			!id ||
			ids.has(id) ||
			typeof name !== "string" ||
			!name.trim() ||
			!definition ||
			definition.id === "saved-searches" ||
			typeof query !== "string"
		)
			continue;
		ids.add(id);
		entries.push({
			id,
			name: name.trim(),
			modeId: definition.id,
			query,
			includeIgnored: includeIgnored === true,
			sorting: normalizeSort(sorting),
			tableSorting: normalizeTableSorting(tableSorting),
			auditKind: definition.id === "audit" && isAuditKind(auditKind) ? auditKind : undefined,
			sourcePaths:
				usesSourceNote(definition.mode) &&
				Array.isArray(sourcePaths) &&
				sourcePaths.length > 0 &&
				sourcePaths.every((path: unknown) => typeof path === "string" && path.length > 0)
					? [...new Set<string>(sourcePaths)]
					: undefined,
		});
	}
	return entries;
}
