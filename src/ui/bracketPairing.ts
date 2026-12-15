export interface InputEdit {
	value: string;
	selectionStart: number;
	selectionEnd: number;
}

/**
 * プロパティの条件 `[key:value]` を打ちやすくするため、角括弧を対で扱う。
 *
 * - `[`: `[]` を挿入してカーソルを中に置く。選択があれば、選択を括弧で囲む
 * - `]`: 直後が `]` なら、挿入せずに越える
 * - Backspace: `[|]` の間なら、両方を消す
 *
 * 対にしない入力は undefined を返し、ブラウザの通常の編集に任せる。
 */
export function pairBracketEdit(
	value: string,
	selectionStart: number,
	selectionEnd: number,
	input: "[" | "]" | "backspace",
): InputEdit | undefined {
	const before = value.slice(0, selectionStart);
	const selected = value.slice(selectionStart, selectionEnd);
	const after = value.slice(selectionEnd);
	if (input === "[") {
		return {
			value: `${before}[${selected}]${after}`,
			selectionStart: selectionStart + 1,
			selectionEnd: selectionEnd + 1,
		};
	}
	const collapsed = selectionStart === selectionEnd;
	if (input === "]") {
		if (!collapsed || !after.startsWith("]")) return undefined;
		return { value, selectionStart: selectionStart + 1, selectionEnd: selectionStart + 1 };
	}
	if (!collapsed || !before.endsWith("[") || !after.startsWith("]")) return undefined;
	return {
		value: `${before.slice(0, -1)}${after.slice(1)}`,
		selectionStart: selectionStart - 1,
		selectionEnd: selectionStart - 1,
	};
}

function bracketInputOf(event: InputEvent): "[" | "]" | "backspace" | undefined {
	// IME の変換中は確定前の文字列なので、対にしない。
	if (event.isComposing) return undefined;
	if (event.inputType === "deleteContentBackward") return "backspace";
	if (event.inputType !== "insertText") return undefined;
	return event.data === "[" || event.data === "]" ? event.data : undefined;
}

/**
 * `beforeinput` で角括弧の入力を差し替える。値を書き換えたあとは `input` を発火させ、
 * 通常の入力と同じ経路で検索を更新させる。
 */
export function handleBracketPairing(event: InputEvent, inputEl: HTMLInputElement): void {
	const input = bracketInputOf(event);
	if (!input) return;
	const { selectionStart, selectionEnd } = inputEl;
	if (selectionStart === null || selectionEnd === null) return;
	const edit = pairBracketEdit(inputEl.value, selectionStart, selectionEnd, input);
	if (!edit) return;
	event.preventDefault();
	const changed = edit.value !== inputEl.value;
	inputEl.value = edit.value;
	inputEl.setSelectionRange(edit.selectionStart, edit.selectionEnd);
	if (changed) inputEl.dispatchEvent(new Event("input", { bubbles: true }));
}
