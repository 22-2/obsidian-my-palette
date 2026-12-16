import type { TFile } from "obsidian";
import type {
	EverythingScope,
	PaletteMode,
	PaletteResult,
	GitCommitResult,
	AuditKind,
	PropertyPage,
} from "src/core/results";
import type { PaletteSort } from "src/core/paletteSorting";

export interface PaletteSearchRequest {
	mode: PaletteMode;
	query: string;
	signal?: AbortSignal;
	everythingScope?: EverythingScope;
	includeIgnored?: boolean;
	auditKind?: AuditKind;
	/** Optional fixed origin used by persistent related-note searches. */
	sourceFile?: TFile;
	/** Several notes at once, for the modes that can list or edit them together (Properties). */
	sourceFiles?: readonly TFile[];
	/** Git履歴のコミットを選んだ後は、そのコミットの変更ファイルを検索する。 */
	gitCommit?: GitCommitResult;
	/** change: の一致から開いたコミットでも全ファイルを表示する。 */
	gitShowAll?: boolean;
	/** ブックマークのツリービューで入ったグループ。最上位からのインデックスのパス。 */
	bookmarkGroup?: readonly number[];
	/** プロパティのモードで入った、1つのキーを編集するページ。 */
	propertyPage?: PropertyPage;
	/** 検索の側で並べ替えるモード(Everything)に渡す、利用者が選んだ並べ替え。 */
	sorting?: PaletteSort;
}

export interface PaletteProvider<TResult extends PaletteResult = PaletteResult> {
	search(request: PaletteSearchRequest): Promise<TResult[]>;
	/** 検索の外で結果が変わったときに知らせる。返す関数で購読をやめる。 */
	subscribe?(listener: () => void): () => void;
}
