import { mkdtemp, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, posix } from "node:path";
import type { GitFileResult } from "src/core/results";
import { contentReference, readVersionBytes } from "src/features/git/gitClient";

/** 履歴の内容を OS の一時フォルダーに別ファイルとして作る。 */
export async function restoreGitFile(result: GitFileResult): Promise<string> {
	const ref = contentReference(result.commit, result.change);
	const data = await readVersionBytes(result.root, ref.hash, ref.path);
	const folder = await mkdtemp(join(tmpdir(), "my-palette-restore-"));
	const path = join(folder, posix.basename(ref.path));
	await writeFile(path, data, { flag: "wx" });
	return path;
}
