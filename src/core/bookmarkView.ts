/**
 * ブックマークのモードの表示形式。data.json に保存される文字列なので、名前は安定した設定のトークンとして扱う。
 * - flat: すべてのブックマークを、グループのパスを付けて1つの一覧に並べる。
 * - tree: 現在のグループの直下だけを出す。グループを選ぶとその中へ入り、Esc で戻る。
 */
export const BOOKMARK_VIEWS = ["flat", "tree"] as const;

export type BookmarkView = (typeof BOOKMARK_VIEWS)[number];

export function isBookmarkView(value: unknown): value is BookmarkView {
	return typeof value === "string" && (BOOKMARK_VIEWS as readonly string[]).includes(value);
}
