import { describe, expect, it } from "vitest";
import { gitStatusTone } from "src/features/git/gitStatusTone";

describe("gitStatusTone", () => {
	it("状態の先頭の文字で色の種類を決める", () => {
		expect(gitStatusTone("A")).toBe("added");
		expect(gitStatusTone("M")).toBe("modified");
		expect(gitStatusTone("D")).toBe("deleted");
		expect(gitStatusTone("R100")).toBe("renamed");
		expect(gitStatusTone("C75")).toBe("renamed");
		expect(gitStatusTone("U")).toBeUndefined();
	});
});
