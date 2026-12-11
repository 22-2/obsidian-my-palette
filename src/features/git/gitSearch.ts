import fuzzysort from "fuzzysort";
import { parseSearchQuery, type QueryNode, type QueryTerm } from "src/core/searchQuery";
import type { GitCommit } from "src/features/git/gitClient";

type GitField = "message" | "author" | "commit" | "after" | "before" | "file" | "change";

function fieldOf(term: QueryTerm): { field: GitField; value: string } | undefined {
	const match = /^(message|author|commit|after|before|file|change):(.*)$/i.exec(term.text);
	if (!match) return;
	return { field: match[1].toLowerCase() as GitField, value: match[2] };
}

function textMatches(term: QueryTerm, values: readonly string[], negative: boolean): boolean {
	const needle = term.text.normalize("NFKC").toLocaleLowerCase();
	return values.some((value) => {
		if (term.exact || negative)
			return value.normalize("NFKC").toLocaleLowerCase().includes(needle);
		return fuzzysort.single(term.text, value) !== null;
	});
}

function dateIsValid(value: string): boolean {
	if (!/^\d{4}-\d{2}-\d{2}$/.test(value)) return false;
	const date = new Date(`${value}T00:00:00Z`);
	return !Number.isNaN(date.getTime()) && date.toISOString().slice(0, 10) === value;
}

function matchesTerm(
	term: QueryTerm,
	commit: GitCommit,
	negative: boolean,
	files: ReadonlyMap<string, ReadonlySet<string>>,
): boolean | undefined {
	const qualifier = fieldOf(term);
	if (!qualifier)
		return textMatches(
			term,
			[commit.hash, commit.subject, commit.author, commit.date],
			negative,
		);
	const { field, value } = qualifier;
	if (!value) return undefined;
	if (field === "file") return files.get(value)?.has(commit.hash) ?? false;
	if (field === "after" || field === "before") {
		if (!dateIsValid(value)) return false;
		const date = commit.date.slice(0, 10);
		return field === "after" ? date >= value : date <= value;
	}
	const text =
		field === "message" ? commit.subject : field === "author" ? commit.author : commit.hash;
	return textMatches({ ...term, text: value }, [text], negative);
}

function matchesNode(
	node: QueryNode,
	commit: GitCommit,
	files: ReadonlyMap<string, ReadonlySet<string>>,
	negative = false,
): boolean | undefined {
	switch (node.kind) {
		case "term":
			return matchesTerm(node, commit, negative, files);
		case "not": {
			const match = matchesNode(node.operand, commit, files, true);
			return match === undefined ? undefined : !match;
		}
		case "and":
		case "or": {
			const matches = node.operands
				.map((part) => matchesNode(part, commit, files, negative))
				.filter((match) => match !== undefined);
			if (!matches.length) return undefined;
			return node.kind === "and" ? matches.every(Boolean) : matches.some(Boolean);
		}
	}
}

export function gitPatterns(query: string, field: "file" | "change"): string[] {
	const node = parseSearchQuery(query);
	const collect = (part: QueryNode): string[] => {
		if (part.kind === "term") {
			const qualifier = fieldOf(part);
			return qualifier?.field === field && qualifier.value ? [qualifier.value] : [];
		}
		if (part.kind === "not") return collect(part.operand);
		return part.operands.flatMap(collect);
	};
	return node ? [...new Set(collect(node))] : [];
}

/** 検索語とコミットごとの、一致したファイル。 */
export type GitPathMatches = ReadonlyMap<string, ReadonlyMap<string, ReadonlySet<string>>>;
const EMPTY_PATHS: ReadonlySet<string> = new Set();

/** OR の枝を保ち、同じ AND 内の change と file だけを同一ファイルで判定する。 */
function branches(node: QueryNode): QueryNode[][] {
	if (node.kind === "or") {
		const result = node.operands.flatMap(branches);
		if (result.length > 256) throw new Error("検索条件の組み合わせが多すぎます。");
		return result;
	}
	if (node.kind !== "and") return [[node]];
	return node.operands.reduce<QueryNode[][]>(
		(result, operand) => {
			const alternatives = branches(operand);
			if (result.length * alternatives.length > 256)
				throw new Error("検索条件の組み合わせが多すぎます。");
			return result.flatMap((left) => alternatives.map((right) => [...left, ...right]));
		},
		[[]],
	);
}

function matchesWithChanges(
	node: QueryNode,
	commit: GitCommit,
	files: ReadonlyMap<string, ReadonlySet<string>>,
	paths: GitPathMatches,
	branchCache: WeakMap<QueryNode, QueryNode[][]>,
	hitPaths?: Set<string>,
	negative = false,
): boolean | undefined {
	const alternatives: boolean[] = [];
	let parsedBranches = branchCache.get(node);
	if (!parsedBranches) {
		parsedBranches = branches(node);
		branchCache.set(node, parsedBranches);
	}
	for (const branch of parsedBranches) {
		let hasCondition = false;
		let valid = true;
		const filePaths: ReadonlySet<string>[] = [];
		const changePaths: ReadonlySet<string>[] = [];
		for (const part of branch) {
			if (part.kind === "not") {
				const value = matchesWithChanges(
					part.operand,
					commit,
					files,
					paths,
					branchCache,
					undefined,
					true,
				);
				if (value !== undefined) {
					hasCondition = true;
					if (value) valid = false;
				}
				continue;
			}
			if (part.kind !== "term") throw new Error("検索条件を解析できません。");
			const field = fieldOf(part);
			if (field && !field.value) continue;
			hasCondition = true;
			if (field?.field === "file" || field?.field === "change") {
				const found =
					paths.get(`${field.field}\0${field.value}`)?.get(commit.hash) ?? EMPTY_PATHS;
				if (field.field === "file") filePaths.push(found);
				else changePaths.push(found);
				if (!found.size) valid = false;
			} else if (!matchesTerm(part, commit, negative, files)) valid = false;
		}
		if (!hasCondition) continue;
		if (valid && changePaths.length && filePaths.length) {
			const all = [...changePaths, ...filePaths];
			valid = [...all[0]].some((path) => all.every((set) => set.has(path)));
		}
		if (valid && hitPaths) collectHitPaths(hitPaths, changePaths, filePaths);
		alternatives.push(valid);
	}
	return alternatives.length ? alternatives.some(Boolean) : undefined;
}

/**
 * change: があれば、その行を含むファイル（file: もあれば同じファイル）を根拠にする。
 * file: だけなら、どれかの file: に一致したファイルをすべて根拠にする。
 */
function collectHitPaths(
	hitPaths: Set<string>,
	changePaths: readonly ReadonlySet<string>[],
	filePaths: readonly ReadonlySet<string>[],
): void {
	if (!changePaths.length) {
		for (const set of filePaths) for (const path of set) hitPaths.add(path);
		return;
	}
	if (!filePaths.length) {
		for (const set of changePaths) for (const path of set) hitPaths.add(path);
		return;
	}
	const all = [...changePaths, ...filePaths];
	for (const path of all[0]) if (all.every((set) => set.has(path))) hitPaths.add(path);
}

/** 条件を満たす枝の肯定の change: と file: について、根拠となるファイルも返す。 */
export function gitCommitMatches(
	query: string,
	commits: readonly GitCommit[],
	paths: GitPathMatches,
): { commit: GitCommit; matchedPaths?: string[] }[] {
	const node = parseSearchQuery(query);
	if (!node) return commits.map((commit) => ({ commit }));
	const branchCache = new WeakMap<QueryNode, QueryNode[][]>();
	return commits.flatMap((commit) => {
		const hitPaths = new Set<string>();
		if (matchesWithChanges(node, commit, new Map(), paths, branchCache, hitPaths) === false)
			return [];
		return [{ commit, ...(hitPaths.size ? { matchedPaths: [...hitPaths] } : {}) }];
	});
}

export function filterGitCommits(
	query: string,
	commits: readonly GitCommit[],
	files: ReadonlyMap<string, ReadonlySet<string>> = new Map(),
	paths?: GitPathMatches,
): GitCommit[] {
	const node = parseSearchQuery(query);
	const branchCache = new WeakMap<QueryNode, QueryNode[][]>();
	return node
		? commits.filter(
				(commit) =>
					(paths
						? matchesWithChanges(node, commit, files, paths, branchCache)
						: matchesNode(node, commit, files)) !== false,
			)
		: [...commits];
}
