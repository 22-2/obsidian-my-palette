import fuzzysort from "fuzzysort";
import { matchPreparer } from "src/core/kana";
import {
	parseSearchQuery,
	positiveTermBranches,
	type QueryNode,
	type QueryProperty,
	type QueryTerm,
} from "src/core/searchQuery";

export interface FuzzyQueryMatch<T> {
	obj: T;
	score: number;
}

export interface FuzzyQueryFieldMatch<T> extends FuzzyQueryMatch<T> {
	/** 検索キーごとに1つのスコア。undefined はそのキーが寄与しなかったこと。 */
	fieldScores: readonly (number | undefined)[];
}

interface NodeMatch {
	score: number;
	fieldScores: (number | undefined)[];
}

function normalize(value: string): string {
	return value.normalize("NFKC").toLocaleLowerCase();
}

function containsTerm(term: QueryTerm, value: string): boolean {
	return normalize(value).includes(normalize(term.text));
}

function termScore(term: QueryTerm, value: string): number | undefined {
	if (!term.exact) return fuzzysort.single(term.text, value)?.score;
	if (!containsTerm(term, value)) return undefined;
	// 正規化した組でスコアを付けると、引用された項もあいまい一致の項と同じ尺度になる。
	// 含まれている文字列は、常に自分自身のあいまい一致になるため。
	return fuzzysort.single(normalize(term.text), normalize(value))?.score;
}

/**
 * 項目のプロパティの値を引く。undefined は、そのキーを持たないこと。値は照合と同じ形に変換済み。
 * 渡されない検索では、プロパティの条件も書かれたままの文字列として照合する。
 */
type PropertyLookup = (key: string) => readonly string[] | undefined;

/**
 * クエリのキーは変換と小文字化を済ませた形で届くので、項目のキーにも同じ変換をかけて比べる。
 * そうしないと、かなの同一視が有効なときに、カタカナのキーが見つからない。
 */
function propertyLookup(
	properties: Readonly<Record<string, readonly string[]>>,
	prepare: (value: string) => string,
): PropertyLookup {
	return (key) => {
		const wanted = normalize(key);
		const found = Object.entries(properties).find(
			([candidate]) => normalize(prepare(candidate)) === wanted,
		);
		return found?.[1].map(prepare);
	};
}

interface MatchTarget {
	values: readonly string[];
	properties?: PropertyLookup;
}

/**
 * 値の条件は、ほかの項と同じく、引用されていなければあいまい一致、引用されていれば包含で判定する。
 * 除外の中では、`containsNode` と同じ理由で常に包含を使う。
 */
function matchesProperty(
	property: QueryProperty,
	exact: boolean,
	properties: PropertyLookup,
): boolean {
	const values = properties(property.key);
	if (values === undefined) return false;
	const { value } = property;
	return value === undefined || values.some((candidate) => valueMatches(value, candidate, exact));
}

function valueMatches(value: string, candidate: string, exact: boolean): boolean {
	return exact
		? normalize(candidate).includes(normalize(value))
		: fuzzysort.single(value, candidate) !== null;
}

export interface MatchedProperty {
	/** 項目に書かれたままのキー。 */
	key: string;
	/** 条件に一致した値。値の条件がなければ、そのキーのすべての値。 */
	values: string[];
}

/**
 * プロパティの条件に一致した、項目の元のキーと値を返す。表示には変換前の表記を使うので、
 * 照合だけを変換後の文字列で行う。
 */
export function matchedProperty(
	term: QueryTerm,
	properties: Readonly<Record<string, readonly string[]>>,
	options: Pick<FuzzyQueryOptions, "foldKana"> = {},
): MatchedProperty | undefined {
	const { property } = term;
	if (!property) return undefined;
	const prepare = matchPreparer(options.foldKana);
	const wanted = normalize(prepare(property.key));
	const found = Object.entries(properties).find(
		([candidate]) => normalize(prepare(candidate)) === wanted,
	);
	if (!found) return undefined;
	const [key, values] = found;
	const { value } = property;
	if (value === undefined) return { key, values: [...values] };
	const preparedValue = prepare(value);
	const matched = values.filter((candidate) =>
		valueMatches(preparedValue, prepare(candidate), term.exact),
	);
	return matched.length ? { key, values: matched } : undefined;
}

/**
 * 除外は単純な包含で判定する。あいまい一致の `!ab` は、`a` の後に `b` が来る値のほとんどを
 * 除外してしまう。それは「ab でない」という意味ではないため。
 */
function containsNode(node: QueryNode, target: MatchTarget): boolean {
	switch (node.kind) {
		case "term":
			if (node.property && target.properties)
				return matchesProperty(node.property, true, target.properties);
			return target.values.some((value) => containsTerm(node, value));
		case "not":
			return !containsNode(node.operand, target);
		case "and":
			return node.operands.every((operand) => containsNode(operand, target));
		case "or":
			return node.operands.some((operand) => containsNode(operand, target));
	}
}

function bestScore(scores: readonly (number | undefined)[]): number | undefined {
	return scores.reduce<number | undefined>(
		(best, score) =>
			score !== undefined && (best === undefined || score > best) ? score : best,
		undefined,
	);
}

/**
 * AND は各オペランドのスコアを足し、OR は最良の代わりの候補を残す。そのため、関係のない代わりの候補が
 * 足し合わされることはない。除外は絞り込むだけで、スコアには寄与しない。
 */
function matchNode(node: QueryNode, target: MatchTarget): NodeMatch | undefined {
	const { values } = target;
	switch (node.kind) {
		case "term": {
			// プロパティの条件は絞り込むだけで、除外と同じくスコアには寄与しない。
			if (node.property && target.properties)
				return matchesProperty(node.property, node.exact, target.properties)
					? { score: 0, fieldScores: values.map(() => undefined) }
					: undefined;
			const fieldScores = values.map((value) => termScore(node, value));
			const score = bestScore(fieldScores);
			return score === undefined ? undefined : { score, fieldScores };
		}
		case "not":
			return containsNode(node.operand, target)
				? undefined
				: { score: 0, fieldScores: values.map(() => undefined) };
		case "and": {
			const matches: NodeMatch[] = [];
			for (const operand of node.operands) {
				const match = matchNode(operand, target);
				if (!match) return undefined;
				matches.push(match);
			}
			return {
				score: matches.reduce((sum, { score }) => sum + score, 0),
				fieldScores: values.map((_, index) => {
					const scores = matches
						.map(({ fieldScores }) => fieldScores[index])
						.filter((score) => score !== undefined);
					return scores.length === 0
						? undefined
						: scores.reduce((sum, score) => sum + score, 0);
				}),
			};
		}
		case "or": {
			const matches = node.operands.flatMap((operand) => matchNode(operand, target) ?? []);
			if (matches.length === 0) return undefined;
			return {
				score: Math.max(...matches.map(({ score }) => score)),
				fieldScores: values.map((_, index) =>
					bestScore(matches.map(({ fieldScores }) => fieldScores[index])),
				),
			};
		}
	}
}

/** クエリに、順位付けに使える項があるかどうか。除外だけ、または何もない場合は false。 */
export function hasPositiveQueryTerms(query: string): boolean {
	return positiveTermBranches(query).length > 0;
}

/**
 * 少なくとも1つの有効な AND の分岐が、連続して完全に一致するかを判定する。これは関連度の一般的な段階。
 * 完全なメタデータのフレーズは、ユーザーがフィールド固有の優先度を先に置いただけで、
 * あいまい一致だけの候補に負けるべきではないため。
 */
export function hasContiguousQueryMatch(query: string, values: readonly string[]): boolean {
	const normalizedValues = values.map(normalize);
	return positiveTermBranches(query).some((terms) =>
		terms.every((term) => {
			const normalizedTerm = normalize(term);
			return normalizedValues.some((value) => value.includes(normalizedTerm));
		}),
	);
}

/**
 * 異なる検索対象の値の中に、クエリの根拠がどれだけ現れるかを数える。各項は、一致した値ごとに
 * 文字数を1回ずつ寄与する。OR の分岐は網羅度で競わせ、関係のない代わりの候補が足し合わされることはない。
 */
export function fuzzyMatchCoverage(query: string, values: readonly string[]): number {
	const distinctValues = new Map<string, string>();
	for (const value of values) {
		const trimmed = value.trim();
		if (!trimmed) continue;
		// メタデータは、同じ別名やタグを大文字・小文字だけ違えて持つことがある。それらの表記を1つと
		// 扱い、重複したメタデータで順位が膨らまないようにする。
		const key = normalize(trimmed);
		if (!distinctValues.has(key)) distinctValues.set(key, trimmed);
	}

	return positiveTermBranches(query).reduce((bestCoverage, terms) => {
		let branchCoverage = 0;
		for (const term of terms) {
			const matchingValueCount = [...distinctValues.values()].filter(
				(value) => fuzzysort.single(term, value) !== null,
			).length;
			// 有効な AND の分岐は、どこかですべての項に一致しなければならない。ここでも同じ条件を保つと、
			// 網羅度は検索が使う分岐を表すことになる。
			if (matchingValueCount === 0) return bestCoverage;
			branchCoverage += Array.from(term.normalize("NFKC")).length * matchingValueCount;
		}
		return Math.max(bestCoverage, branchCoverage);
	}, 0);
}

export interface FuzzyQueryOptions<T = unknown> {
	/** ひらがなとカタカナを同じ文字として扱う。クエリと検索対象の両方に同じ変換をかける。 */
	foldKana?: boolean;
	/**
	 * `[key]` と `[key:value]` を評価するための、項目のプロパティ。キーは大文字・小文字を区別せずに引く。
	 * 渡さない検索では、それらの条件も書かれたままの文字列として照合する。
	 */
	properties?: (item: T) => Readonly<Record<string, readonly string[]>>;
}

/**
 * 検索しつつ、各キーの寄与を保持する。ファイル名とエイリアスのように、そうしないと区別できない
 * 一致を、呼び出し元が見分けるために使う。正の項がないクエリは入力の順序を保つので、除外だけが、
 * 空のクエリで呼び出し元が示す一覧を絞り込む。
 */
export function searchFuzzyQueryWithFieldScores<T>(
	query: string,
	items: readonly T[],
	keys: readonly ((item: T) => string)[],
	options: FuzzyQueryOptions<T> = {},
): FuzzyQueryFieldMatch<T>[] {
	// Why: 変換は入口で一度だけかける。以降の照合は、クエリと値の両方が同じ形の文字列を比べる。
	const prepare = matchPreparer(options.foldKana);
	const node = parseSearchQuery(prepare(query));
	if (!node)
		return items.map((obj) => ({ obj, score: 0, fieldScores: keys.map(() => undefined) }));

	return items
		.flatMap((obj) => {
			const match = matchNode(node, {
				values: keys.map((key) => prepare(key(obj))),
				properties: options.properties
					? propertyLookup(options.properties(obj), prepare)
					: undefined,
			});
			return match ? [{ obj, ...match }] : [];
		})
		.sort((a, b) => b.score - a.score);
}

/** `src/features/search/query/searchQuery` に記述された、共通の検索構文を適用する。 */
export function searchFuzzyQuery<T>(
	query: string,
	items: readonly T[],
	keys: readonly ((item: T) => string)[],
	options: FuzzyQueryOptions<T> = {},
): FuzzyQueryMatch<T>[] {
	return searchFuzzyQueryWithFieldScores(query, items, keys, options).map(({ obj, score }) => ({
		obj,
		score,
	}));
}
