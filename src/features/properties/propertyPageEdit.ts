import { Notice, type App, type TFile } from "obsidian";
import type MyPalettePlugin from "src/main";
import {
	propertyTargetPaths,
	type PropertyPage,
	type PropertyResult,
	type PropertyValueEdit,
	type PropertyValueKind,
} from "src/core/results";
import { applyTagChanges } from "src/features/tags/insertTags";
import { applyListChanges, applyListChangesToFiles } from "src/features/properties/propertyValues";
import { propertyPageFiles } from "src/features/properties/propertyPageRows";
import { writeScalarProperty } from "src/features/properties/scalarPropertyOperations";
import { t } from "src/i18n";

/** 編集の操作の後に、パレットがすること。 */
export type PropertyEditStep =
	/** 1つのキーを編集するページへ入る。`input` はそのページの最初の入力。 */
	| { type: "page"; page: PropertyPage; input?: string }
	/** 今の一覧に残る。書き込みがあれば、メタデータの更新を受けて一覧が描き直される。 */
	| { type: "stay" }
	/** 1つ前の一覧へ戻る。 */
	| { type: "back" };

const STAY: PropertyEditStep = { type: "stay" };

function valuePage(
	key: string,
	valueKind: PropertyValueKind,
	targetPaths: readonly string[],
): PropertyPage {
	return { kind: "property-value", key, valueKind, targetPaths };
}

function initialText(value: unknown): string {
	return typeof value === "string" || typeof value === "number" ? String(value) : "";
}

/**
 * キーの一覧の行を選んだときの編集を始める。タグとリストと1つの値は、そのキーのページへ入り、
 * チェックボックスはその場で切り替える。複数のノートにまたがる行は、それらすべてを編集する。
 * 今それができるのは、タグとリストの値だけ。
 */
export async function startPropertyEdit(
	plugin: MyPalettePlugin,
	result: PropertyResult,
): Promise<PropertyEditStep> {
	const targetPaths = propertyTargetPaths(result);
	const files = targetPaths.flatMap((path) => plugin.app.vault.getFileByPath(path) ?? []);
	if (files.length === 0) {
		new Notice(t("property.error.noteGone"));
		return STAY;
	}
	const many = files.length > 1;
	switch (result.kind) {
		case "tags":
		case "list":
			return { type: "page", page: valuePage(result.key, result.kind, targetPaths) };
		case "new":
			return { type: "page", page: { kind: "property-new", key: result.key, targetPaths } };
		case "unsupported":
			new Notice(t("property.notice.editInSource"));
			return STAY;
		case "checkbox":
		case "text":
		case "number":
		case "date":
		case "datetime": {
			if (many) {
				new Notice(t("property.notice.bulkUnsupported", { key: result.key }));
				return STAY;
			}
			if (result.kind === "checkbox") {
				await toggleCheckbox(plugin.app, files[0], result.key);
				return STAY;
			}
			// Why: 今の値を入力に入れておくと、少し直すだけの編集がすぐにできる。
			const current: unknown = plugin.app.metadataCache.getFileCache(files[0])?.frontmatter?.[
				result.key
			];
			return {
				type: "page",
				page: valuePage(result.key, result.kind, targetPaths),
				input: initialText(current),
			};
		}
	}
}

/** 値が true でなければ true にする。キーがなければ true として追加する。 */
async function toggleCheckbox(app: App, file: TFile, key: string): Promise<void> {
	const current: unknown = app.metadataCache.getFileCache(file)?.frontmatter?.[key];
	const next = current !== true;
	const result = await writeScalarProperty(app, file, key, next);
	if (!result.ok) {
		new Notice(t("property.error.updateFailed", { name: file.basename }));
		return;
	}
	new Notice(t("property.notice.set", { key, value: String(next), name: file.basename }));
}

/**
 * ページの行を選んだときの書き込みをする。書き込んだ後もページに残り、続けて編集できる。
 * Why: 値を1つずつ足したり外したりするたびにパレットを開き直さなくて済むように。
 */
export async function applyPropertyPageEdit(
	plugin: MyPalettePlugin,
	page: PropertyPage,
	edit: PropertyValueEdit,
): Promise<PropertyEditStep> {
	const files = propertyPageFiles(plugin.app, page);
	if (files.length === 0) {
		new Notice(t("property.error.noteGone"));
		return STAY;
	}
	if (edit.type === "start") {
		if (edit.kind !== "checkbox")
			return { type: "page", page: valuePage(page.key, edit.kind, page.targetPaths) };
		// チェックボックスには選ぶ値がないので、書き込んでキーの一覧へ戻る。
		await toggleCheckbox(plugin.app, files[0], page.key);
		return { type: "back" };
	}
	if (edit.type === "set") {
		const [file] = files;
		const written = await writeScalarProperty(plugin.app, file, page.key, edit.value);
		if (!written.ok) new Notice(t("property.error.updateFailed", { name: file.basename }));
		return STAY;
	}
	const changes =
		edit.type === "add" ? { add: [edit.value], remove: [] } : { add: [], remove: [edit.value] };
	if (page.kind === "property-value" && page.valueKind === "tags") {
		await applyTagChanges(plugin.app, files, changes, plugin.recentTagStore);
		return STAY;
	}
	if (files.length === 1) {
		await applyListChanges(plugin.app, files[0], page.key, changes);
		return STAY;
	}
	const { updated, failed } = await applyListChangesToFiles(plugin.app, files, page.key, changes);
	if (updated > 0)
		new Notice(t("property.notice.updatedMany", { key: page.key, count: updated }));
	if (failed > 0)
		new Notice(t("property.error.updateFailedKey", { key: page.key, count: failed }));
	return STAY;
}
