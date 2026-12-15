import { describe, expect, it } from "vitest";
import { pairBracketEdit } from "src/ui/bracketPairing";

describe("角括弧の対の入力", () => {
	it("`[` で `[]` を挿入し、カーソルを中に置きます", () => {
		expect(pairBracketEdit("plan ", 5, 5, "[")).toEqual({
			value: "plan []",
			selectionStart: 6,
			selectionEnd: 6,
		});
	});

	it("選択があれば、選択を括弧で囲みます", () => {
		expect(pairBracketEdit("a status b", 2, 8, "[")).toEqual({
			value: "a [status] b",
			selectionStart: 3,
			selectionEnd: 9,
		});
	});

	it("直後の `]` は挿入せずに越え、そうでなければ通常の入力に任せます", () => {
		expect(pairBracketEdit("[status]", 7, 7, "]")).toEqual({
			value: "[status]",
			selectionStart: 8,
			selectionEnd: 8,
		});
		expect(pairBracketEdit("[status", 7, 7, "]")).toBeUndefined();
	});

	it("空の `[]` の間の Backspace は両方を消し、それ以外は通常の削除に任せます", () => {
		expect(pairBracketEdit("a []", 3, 3, "backspace")).toEqual({
			value: "a ",
			selectionStart: 2,
			selectionEnd: 2,
		});
		expect(pairBracketEdit("[a]", 2, 2, "backspace")).toBeUndefined();
		expect(pairBracketEdit("[]", 0, 2, "backspace")).toBeUndefined();
	});
});
