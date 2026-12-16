import type { App, TFile } from "obsidian";
import type {
	NewPropertyKind,
	PropertyPage,
	PropertyValueEdit,
	PropertyValueResult,
} from "src/core/results";
import { searchFuzzyQuery } from "src/core/fuzzyQuery";
import { typedNewValue, type NewValueRules } from "src/core/newValue";
import { ICONS } from "src/core/icons";
import { readList } from "src/features/properties/propertyList";
import { propertyInputRows } from "src/features/properties/propertyInput";
import { PROPERTY_KIND_ICONS } from "src/features/properties/propertyKind";
import { vaultValuesOf } from "src/features/properties/propertyValues";
import { tagChoicesFor } from "src/features/tags/insertTags";
import type { TagChoice } from "src/features/tags/tagChoices";
import { buildTagSuggestions } from "src/features/tags/tagSuggestions";
import { t } from "src/i18n";

const SEPARATOR = " · ";

const LIST_VALUE_RULES: NewValueRules = {
	normalize: (query) => query.trim(),
	isValid: (value) => !value.includes("\n"),
	keyOf: (value) => value,
};

interface PageRowInit {
	key: string;
	/** 行の識別子。書き込みの前後で同じ値の行が同じになるよう、状態ではなく値から作る。 */
	id: string;
	primary: string;
	secondary: string;
	icon: string;
	edit?: PropertyValueEdit;
}

function pageRow({ key, id, primary, secondary, icon, edit }: PageRowInit): PropertyValueResult {
	return {
		id: `property-page:${key}:${id}`,
		mode: "property",
		kind: "value",
		key,
		primary,
		secondary,
		icon,
		...(edit ? { edit } : {}),
	};
}

export interface PropertyPageSource {
	app: App;
	/** 最近付けたタグ。タグの候補を並べるのに使う。 */
	recentTags: readonly string[];
}

/** ページが編集する、まだ存在するノート。 */
export function propertyPageFiles(app: App, page: PropertyPage): TFile[] {
	return page.targetPaths.flatMap((path) => app.vault.getFileByPath(path) ?? []);
}

/** プロパティのページに出す行。ノートがすべて消えていれば空。 */
export function propertyPageRows(
	{ app, recentTags }: PropertyPageSource,
	page: PropertyPage,
	query: string,
): PropertyValueResult[] {
	const files = propertyPageFiles(app, page);
	if (files.length === 0) return [];
	if (page.kind === "property-new") return newKindRows(page.key, files.length > 1, query);
	switch (page.valueKind) {
		case "tags":
			return tagRows(tagChoicesFor(app, files, { getIds: () => recentTags }), files, query);
		case "list":
			return listRows(
				page.key,
				currentLists(app, files, page.key),
				vaultValuesOf(app, page.key),
				query,
			);
		case "text":
		case "number":
		case "date":
		case "datetime": {
			const current: unknown = app.metadataCache.getFileCache(files[0])?.frontmatter?.[
				page.key
			];
			return propertyInputRows({
				kind: page.valueKind,
				query,
				current,
				vaultValues: vaultValuesOf(app, page.key),
			}).map((row, index) =>
				pageRow({
					key: page.key,
					// Why: 先頭は入力した値の行で、入力のたびに中身が変わる。位置で同じ行とみなす。
					id: index === 0 ? "input" : `vault:${row.label}`,
					primary: row.label,
					secondary: row.description,
					icon: row.icon,
					edit: row.value === undefined ? undefined : { type: "set", value: row.value },
				}),
			);
		}
	}
}

function currentLists(app: App, files: readonly TFile[], key: string): string[][] {
	return files.map((file) => readList(app.metadataCache.getFileCache(file)?.frontmatter?.[key]));
}

/** 付いている値のしるし。すべての対象にある、一部にある、どれにもない。 */
function appliedIcon(applied: number, total: number): string {
	if (applied === 0) return ICONS.unchecked;
	return applied === total ? ICONS.checked : ICONS.partiallyChecked;
}

/**
 * すべての対象にある値は Enter で外し、それ以外は Enter で残りの対象に付ける。
 * Why: 一部にだけある値を外すより、そろえる方が多いので、まず付ける。もう一度押せば外せる。
 */
function toggleEdit(value: string, applied: number, total: number): PropertyValueEdit {
	return applied === total ? { type: "remove", value } : { type: "add", value };
}

function partialLabel(applied: number, total: number): string | undefined {
	return applied > 0 && applied < total
		? t("property.badge.partial", { count: applied, total })
		: undefined;
}

function joinSecondary(...parts: (string | undefined)[]): string {
	return parts.filter((part): part is string => Boolean(part)).join(SEPARATOR);
}

function tagReason(choice: TagChoice): string | undefined {
	if (choice.reason === "recent") return t("property.page.recentTag");
	if (choice.reason === "related")
		return t("property.page.relatedTag", { count: choice.relatedCount ?? 0 });
	return undefined;
}

/** タグの行。入力した新しいタグを先頭に、付いているタグも候補と同じ並びで出す。 */
export function tagRows(
	choices: readonly TagChoice[],
	files: readonly TFile[],
	query: string,
): PropertyValueResult[] {
	const total = files.length;
	return buildTagSuggestions(choices, query).map((suggestion) => {
		if (suggestion.type === "new")
			return pageRow({
				key: "tags",
				id: `tag:${suggestion.tag}`,
				primary: `#${suggestion.tag}`,
				secondary: t("property.badge.newValue"),
				icon: ICONS.add,
				edit: { type: "add", value: suggestion.tag },
			});
		const { choice } = suggestion;
		const applied = choice.registered ? total : (choice.appliedCount ?? 0);
		return pageRow({
			key: "tags",
			id: `tag:${choice.tag}`,
			primary: `#${choice.tag}`,
			secondary: joinSecondary(
				partialLabel(applied, total),
				tagReason(choice),
				t("tag.noteCount", { count: choice.count }),
			),
			icon: appliedIcon(applied, total),
			edit: toggleEdit(choice.tag, applied, total),
		});
	});
}

/**
 * リストの値の行。すべての対象にある値、一部にある値、Vault のほかのノートが使う値の順に並べる。
 * 入力がどの値とも一致しなければ、それを新しい値として先頭に出す。
 */
export function listRows(
	key: string,
	current: readonly (readonly string[])[],
	vaultValues: readonly string[],
	query: string,
): PropertyValueResult[] {
	const total = current.length;
	const counts = new Map<string, number>();
	for (const values of current)
		for (const value of new Set(values)) counts.set(value, (counts.get(value) ?? 0) + 1);
	const every = [...counts].filter(([, n]) => n === total);
	const some = [...counts].filter(([, n]) => n < total);
	const others = vaultValues
		.filter((value) => !counts.has(value))
		.map((value) => [value, 0] as const);
	const rows = [...every, ...some, ...others].map(([value, applied]) =>
		pageRow({
			key,
			id: `value:${value}`,
			primary: value,
			secondary: joinSecondary(
				partialLabel(applied, total),
				applied === 0 ? t("property.input.usedInVault") : undefined,
			),
			icon: appliedIcon(applied, total),
			edit: toggleEdit(value, applied, total),
		}),
	);
	const matched = query.trim()
		? searchFuzzyQuery(query, rows, [(row) => row.primary]).map(({ obj }) => obj)
		: rows;
	const newValue = typedNewValue(query, [...counts.keys(), ...vaultValues], LIST_VALUE_RULES);
	if (!newValue) return matched;
	const newRow = pageRow({
		key,
		id: `value:${newValue}`,
		primary: newValue,
		secondary: t("property.badge.newValue"),
		icon: ICONS.add,
		edit: { type: "add", value: newValue },
	});
	return [newRow, ...matched];
}

const NEW_KINDS: readonly NewPropertyKind[] = [
	"text",
	"list",
	"number",
	"checkbox",
	"date",
	"datetime",
];

/** 新しいキーの種類の行。複数のノートには今のところリストの値しか書けないので、ほかを出さない。 */
export function newKindRows(key: string, many: boolean, query: string): PropertyValueResult[] {
	const kinds = many ? NEW_KINDS.filter((kind) => kind === "list") : NEW_KINDS;
	const rows = kinds.map((kind) =>
		pageRow({
			key,
			id: `kind:${kind}`,
			primary: t(`property.kind.${kind}`),
			secondary: "",
			icon: PROPERTY_KIND_ICONS[kind],
			edit: { type: "start", kind },
		}),
	);
	return query.trim()
		? searchFuzzyQuery(query, rows, [(row) => row.primary]).map(({ obj }) => obj)
		: rows;
}
