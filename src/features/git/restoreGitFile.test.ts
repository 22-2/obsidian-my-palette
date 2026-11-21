import { expect, it, vi } from "vitest";
import { readFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { basename, dirname, relative } from "node:path";
import type { GitFileResult } from "src/core/results";
import { restoreGitFile } from "src/features/git/restoreGitFile";
import { readVersionBytes } from "src/features/git/gitClient";

vi.mock("src/features/git/gitClient", async (importOriginal) => ({
	...(await importOriginal<typeof import("src/features/git/gitClient")>()),
	readVersionBytes: vi.fn(),
}));

it("restores deleted binary files as distinct copies in the OS temporary folder", async () => {
	const parent = "a".repeat(40);
	const bytes = Buffer.from([0, 255, 128]);
	vi.mocked(readVersionBytes).mockResolvedValue(bytes);
	const result = {
		root: "repo",
		commit: { hash: "b".repeat(40), parents: [parent] },
		change: { path: "missing/image.bin", status: "D" },
	} as GitFileResult;
	const first = await restoreGitFile(result);
	const second = await restoreGitFile(result);
	try {
		expect(readVersionBytes).toHaveBeenCalledWith("repo", parent, "missing/image.bin");
		expect(relative(tmpdir(), first)).not.toMatch(/^\.\./);
		expect(basename(first)).toBe("image.bin");
		expect(first).not.toBe(second);
		expect(await readFile(first)).toEqual(bytes);
		expect(await readFile(second)).toEqual(bytes);
	} finally {
		await rm(dirname(first), { recursive: true, force: true });
		await rm(dirname(second), { recursive: true, force: true });
	}
});
