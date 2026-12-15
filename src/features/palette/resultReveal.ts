import { MarkdownView, type EditorRange, type WorkspaceLeaf } from "obsidian";
import type { PaletteMode, PaletteResult } from "src/core/results";
import { contentPreviewTerm } from "src/features/palette/contentPreview";
import { highlightEditorRanges } from "src/platform/obsidianInternals";

/**
 * 結果を開いたあと、そのノートの中で何を見せるか。Enter で開くときも右矢印のプレビューでも、
 * 同じ記述を {@link revealInLeaf} が適用する。位置を結果に持たせず検索語から求めるものは、
 * 開いた時点のエディターの内容で探すので、プレビューの後に編集されていてもずれない。
 */
export type ResultReveal =
	/** その行にカーソルを置くだけ。リンクの位置。 */
	| { kind: "cursor"; line: number }
	/** その行へ移動して中央に寄せ、検索の一致と同じように強調する。見出し。 */
	| { kind: "line"; line: number }
	/** 本文の一致をすべて強調し、最初の一致へ移動する。Everything の `content:`。 */
	| { kind: "text"; term: string };

/** 結果を出した検索。結果のモードと同じモードの検索語だけを使う。 */
export interface ResultSearch {
	mode: PaletteMode;
	query: string;
}

const MAX_TEXT_MATCHES = 500;

export function resultReveal(
	result: PaletteResult,
	search: ResultSearch | undefined,
): ResultReveal | undefined {
	if (result.mode === "link" || result.mode === "backlink")
		return { kind: "cursor", line: result.line };
	if (result.mode === "heading") return { kind: "line", line: result.line };
	// ほかのモードの検索語は、この結果の一致を表していない。
	if (search?.mode !== result.mode) return undefined;
	if (result.mode === "everything") {
		const term = contentPreviewTerm(search.query);
		return term ? { kind: "text", term } : undefined;
	}
	return undefined;
}

export function revealInLeaf(leaf: WorkspaceLeaf | undefined, reveal: ResultReveal): void {
	if (!leaf) return;
	// カーソルだけなら、Markdown 以外でもエディターを持つビューに置ける。
	if (reveal.kind === "cursor") {
		cursorEditorOf(leaf)?.setCursor({ line: reveal.line, ch: 0 });
		return;
	}
	const view = leaf.view;
	if (!(view instanceof MarkdownView)) return;
	// 強調は後から付けるので、そのときもまだ同じノートを表示しているかを確かめる。
	const shown = () => leaf.view === view;
	switch (reveal.kind) {
		case "line":
			revealLine(view, reveal.line);
			return;
		case "text":
			revealText(view, reveal.term, shown);
			return;
	}
}

type CursorEditor = { setCursor: (position: { line: number; ch: number }) => void };

function cursorEditorOf(leaf: WorkspaceLeaf): CursorEditor | undefined {
	const editor = (leaf.view as { editor?: Partial<CursorEditor> } | undefined)?.editor;
	return typeof editor?.setCursor === "function" ? (editor as CursorEditor) : undefined;
}

function revealLine(view: MarkdownView, line: number): void {
	const { editor } = view;
	const from = { line, ch: 0 };
	const to = { line, ch: editor.getLine(line).length };
	editor.setCursor(from);
	editor.scrollIntoView({ from, to }, true);
	// 移動の処理が終わってから強調を付ける。
	queueMicrotask(() => highlightEditorRanges(view, [{ from, to }]));
}

function revealText(view: MarkdownView, term: string, shown: () => boolean): void {
	if (view.getMode() !== "source") return;
	const { editor } = view;
	const escaped = term.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
	const ranges: EditorRange[] = [];
	for (const match of editor.getValue().matchAll(new RegExp(escaped, "giu"))) {
		ranges.push({
			from: editor.offsetToPos(match.index),
			to: editor.offsetToPos(match.index + match[0].length),
		});
		if (ranges.length >= MAX_TEXT_MATCHES) break;
	}
	highlightRanges(view, ranges, shown);
}

function highlightRanges(view: MarkdownView, ranges: EditorRange[], shown: () => boolean): void {
	if (!ranges.length) return;
	view.editor.scrollIntoView(ranges[0], true);
	queueMicrotask(() => {
		if (shown()) highlightEditorRanges(view, ranges);
	});
}
