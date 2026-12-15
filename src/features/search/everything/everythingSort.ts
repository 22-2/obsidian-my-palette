import {
	EVERYTHING_SORT_KEYS,
	type PaletteSort,
	type PaletteSortKey,
} from "src/core/paletteSorting";

/*
 * Why: 結果は Everything が返す上位の件数だけなので、手元で並べ直すと「新しい順の上位」にならない。
 * 並べ替えは検索のときに Everything 本体へ渡す。
 */

type EverythingSortKey = (typeof EVERYTHING_SORT_KEYS)[number];

function isEverythingSortKey(key: PaletteSortKey): key is EverythingSortKey {
	return (EVERYTHING_SORT_KEYS as readonly PaletteSortKey[]).includes(key);
}

const HTTP_SORT: Record<EverythingSortKey, string> = {
	name: "name",
	path: "path",
	modified: "date_modified",
};

const ES_SORT: Record<EverythingSortKey, string> = {
	name: "name",
	path: "path",
	modified: "date-modified",
};

/** HTTP サーバーの `sort` と `ascending`。並べ替えがなければ、Everything の既定の順序のまま。 */
export function everythingHttpSortParams(sort: PaletteSort | undefined): [string, string][] {
	if (!sort || !isEverythingSortKey(sort.key)) return [];
	return [
		["sort", HTTP_SORT[sort.key]],
		["ascending", sort.desc ? "0" : "1"],
	];
}

/** es.exe の `-sort` と向きの指定。値は固定の文字列だけなので、コマンドラインに直接書ける。 */
export function everythingEsSortArgs(sort: PaletteSort | undefined): string[] {
	if (!sort || !isEverythingSortKey(sort.key)) return [];
	return ["-sort", ES_SORT[sort.key], sort.desc ? "-sort-descending" : "-sort-ascending"];
}
