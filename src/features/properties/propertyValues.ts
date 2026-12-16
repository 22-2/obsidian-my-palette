import { Notice, type App, type TFile } from "obsidian";
import type { MultiSelectChanges } from "src/ui/multiSelectChanges";
import {
	writeListChanges,
	writeListChangesToFiles,
} from "src/features/properties/listPropertyOperations";
import { getFrontmatterValuesForKey } from "src/platform/obsidianInternals";
import { t } from "src/i18n";

export function vaultValuesOf(app: App, key: string): string[] {
	// API がなければ、一覧はノート自身の値だけになる。
	const values = getFrontmatterValuesForKey(app, key);
	return Array.isArray(values)
		? values.filter((value): value is string => typeof value === "string")
		: [];
}

/**
 * リストのプロパティの変更された値を書き込む。残す値の順序は保ち、新しい値は末尾に足す。
 * 空になったリストはキーを削除する。
 */
export async function applyListChanges(
	app: App,
	file: TFile,
	key: string,
	changes: MultiSelectChanges<string>,
): Promise<boolean> {
	const updated = await writeListChanges(app, file, key, changes);
	if (!updated) {
		new Notice(t("property.error.updateFailed", { name: file.basename }));
	}
	return updated;
}

/** 一括の書き込みで、変更できたノートの数と、できなかったノートの数。 */
export interface BulkWriteResult {
	updated: number;
	failed: number;
}

/**
 * 同じ変更をすべてのノートに、1つずつ適用する。1つのノートが(壊れた YAML などで)失敗しても、
 * 残りは止まらない。変更によって元のままになったノートも、更新済みとして数える。
 */
export async function applyListChangesToFiles(
	app: App,
	files: readonly TFile[],
	key: string,
	changes: MultiSelectChanges<string>,
): Promise<BulkWriteResult> {
	const results = await writeListChangesToFiles(app, files, key, changes);
	return {
		updated: results.filter((result) => result.result === "updated").length,
		failed: results.filter((result) => result.result === "failed").length,
	};
}
