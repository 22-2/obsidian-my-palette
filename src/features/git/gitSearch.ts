import fuzzysort from "fuzzysort";
import { parseSearchQuery, type QueryNode, type QueryTerm } from "src/core/searchQuery";
import type { GitCommit } from "src/features/git/gitClient";

type GitField = "message" | "author" | "commit" | "after" | "before" | "file";

function fieldOf(term: QueryTerm): { field: GitField; value: string } | undefined {
	const match = /^(message|author|commit|after|before|file):(.*)$/i.exec(term.text);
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

export function gitFilePatterns(query: string): string[] {
	const node = parseSearchQuery(query);
	const collect = (part: QueryNode): string[] => {
		if (part.kind === "term") {
			const qualifier = fieldOf(part);
			return qualifier?.field === "file" && qualifier.value ? [qualifier.value] : [];
		}
		if (part.kind === "not") return collect(part.operand);
		return part.operands.flatMap(collect);
	};
	return node ? [...new Set(collect(node))] : [];
}

export function filterGitCommits(
	query: string,
	commits: readonly GitCommit[],
	files: ReadonlyMap<string, ReadonlySet<string>> = new Map(),
): GitCommit[] {
	const node = parseSearchQuery(query);
	return node
		? commits.filter((commit) => matchesNode(node, commit, files) !== false)
		: [...commits];
}
