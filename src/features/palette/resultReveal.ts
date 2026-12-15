import { MarkdownView, type WorkspaceLeaf } from "obsidian";
import type { PaletteMode, PaletteResult } from "src/core/results";
import { positivePropertyTerms } from "src/core/searchQuery";
import { contentPreviewTerm } from "src/features/palette/contentPreview";
import { getVaultConfig } from "src/platform/obsidianInternals";

/**
 * 結果を開いたあと、そのノートの中で何を見せるか。Enter で開くときも右矢印のプレビューでも、
 * 同じ記述を {@link revealInLeaf} が適用する。位置を結果に持たせず検索語から求めるものは、
 * 開いた時点のノートの内容で探すので、プレビューの後に編集されていてもずれない。
 */
export type ResultReveal =
	/** その行にカーソルを置くだけ。リンクの位置。 */
	| { kind: "cursor"; line: number }
	/** その行へ移動して、検索の一致と同じように強調する。見出し。 */
	| { kind: "line"; line: number }
	/** 本文の一致をすべて強調し、最初の一致へ移動する。Everything の `content:`。 */
	| { kind: "text"; term: string }
	/** プロパティ欄のその行へ移動する。キーは小文字。ノートの `[key:value]`。 */
	| { kind: "properties"; keys: string[] };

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
	if (result.mode === "file") {
		const keys = [
			...new Set(
				positivePropertyTerms(search.query).flatMap(({ property }) =>
					property ? [property.key] : [],
				),
			),
		];
		return keys.length ? { kind: "properties", keys } : undefined;
	}
	return undefined;
}

/**
 * Obsidian 本体の検索がノートを開くときに使う一時的な状態。本体がエディターと読み取りビューの
 * 両方で、行の強調・本文の範囲の強調・プロパティ欄へのフォーカスを、見た目をそろえて行う。
 */
export type RevealState =
	| { line: number }
	| { match: { content: string; matches: [number, number][] } }
	| { propertyMatches: { key: string }[] };

/**
 * 開いたノートに、見せるものを適用する。強調は Obsidian 本体の検索と同じ仕組みに任せ、
 * プラグインは「どこを」だけを決める。
 */
export async function revealInLeaf(
	leaf: WorkspaceLeaf | undefined,
	reveal: ResultReveal,
): Promise<void> {
	if (!leaf) return;
	// カーソルだけなら、Markdown 以外でもエディターを持つビューに置ける。
	if (reveal.kind === "cursor") {
		cursorEditorOf(leaf)?.setCursor({ line: reveal.line, ch: 0 });
		return;
	}
	const view = leaf.view;
	if (!(view instanceof MarkdownView)) return;
	const state = revealState(reveal, view.getViewData(), frontmatterShownAsText(view));
	if (!state) return;
	leaf.setEphemeralState(state);
	// 本体はプロパティ欄を非同期にフォーカスする。右矢印のプレビューでは、その後でパレットが
	// 入力欄へフォーカスを戻せるよう、描画が一巡するまで待ってから返す。
	if ("propertyMatches" in state) await nextFrames(view, 2);
}

/** 見せるものと開いたノートの内容から、本体に渡す状態を作る。一致がなければ undefined。 */
export function revealState(
	reveal: Exclude<ResultReveal, { kind: "cursor" }>,
	content: string,
	frontmatterIsText: boolean,
): RevealState | undefined {
	switch (reveal.kind) {
		case "line":
			return { line: reveal.line };
		case "text": {
			const matches = textMatches(content, reveal.term);
			return matches.length ? { match: { content, matches } } : undefined;
		}
		case "properties": {
			// フロントマターが生のテキストで見えているときは、プロパティ欄がないので行を強調する。
			if (!frontmatterIsText) return { propertyMatches: reveal.keys.map((key) => ({ key })) };
			const matches = lineOffsets(content, frontmatterPropertyLines(content, reveal.keys));
			return matches.length ? { match: { content, matches } } : undefined;
		}
	}
}

function textMatches(content: string, term: string): [number, number][] {
	const escaped = term.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
	const matches: [number, number][] = [];
	for (const match of content.matchAll(new RegExp(escaped, "giu"))) {
		matches.push([match.index, match.index + match[0].length]);
		if (matches.length >= MAX_TEXT_MATCHES) break;
	}
	return matches;
}

function lineOffsets(
	content: string,
	ranges: readonly { from: number; to: number }[],
): [number, number][] {
	const starts = [0];
	for (const line of content.matchAll(/\n/g)) starts.push(line.index + 1);
	const lineEnd = (line: number) => {
		const next = starts[line + 1];
		if (next === undefined) return content.length;
		return content[next - 2] === "\r" ? next - 2 : next - 1;
	};
	return ranges.map(({ from, to }) => [starts[from], lineEnd(to)]);
}

/**
 * ソースモード、または「プロパティを文書内に表示」がソースのとき、フロントマターは生のテキストで見える。
 * 本体はそのときプロパティ欄にフォーカスできず、先頭へ移動するだけなので、行の強調に切り替える。
 */
function frontmatterShownAsText(view: MarkdownView): boolean {
	if (view.getMode() !== "source") return false;
	if (getVaultConfig(view.app, "propertiesInDocument") === "source") return true;
	return (view.getState() as { source?: unknown }).source === true;
}

function nextFrames(view: MarkdownView, count: number): Promise<void> {
	const win = view.containerEl.ownerDocument.defaultView;
	return new Promise((resolve) => {
		const step = (left: number) => {
			if (!win || left === 0) resolve();
			else win.requestAnimationFrame(() => step(left - 1));
		};
		step(count);
	});
}

type CursorEditor = { setCursor: (position: { line: number; ch: number }) => void };

function cursorEditorOf(leaf: WorkspaceLeaf): CursorEditor | undefined {
	const editor = (leaf.view as { editor?: Partial<CursorEditor> } | undefined)?.editor;
	return typeof editor?.setCursor === "function" ? (editor as CursorEditor) : undefined;
}

/**
 * フロントマターの中で、指定したキーの行と、その値が続く行(リストやインデントされた行)の範囲を返す。
 * キーは大文字・小文字を区別せず、引用符で囲まれたキーも読む。
 */
export function frontmatterPropertyLines(
	text: string,
	keys: readonly string[],
): { from: number; to: number }[] {
	const lines = text.split(/\r?\n/);
	if (lines[0]?.trimEnd() !== "---") return [];
	const end = lines.findIndex((line, index) => index > 0 && /^(---|\.\.\.)\s*$/.test(line));
	if (end === -1) return [];
	const wanted = new Set(keys.map((key) => key.toLocaleLowerCase()));
	const ranges: { from: number; to: number }[] = [];
	for (let index = 1; index < end; index++) {
		const key = /^(?:"([^"]+)"|'([^']+)'|([^\s#:][^:]*?))\s*:(?:\s|$)/.exec(lines[index]);
		const name = key?.[1] ?? key?.[2] ?? key?.[3];
		if (!name || !wanted.has(name.toLocaleLowerCase())) continue;
		let last = index;
		while (last + 1 < end && /^(\s+\S|-\s|-$)/.test(lines[last + 1])) last++;
		ranges.push({ from: index, to: last });
		index = last;
	}
	return ranges;
}
