import type { App } from "obsidian";
import { afterEach, describe, expect, it, vi } from "vitest";
import { logger } from "src/core/logger";
import {
	calculateFileUsageScore,
	FILE_USAGE_MAX_FREQUENCY,
	FILE_USAGE_RECENCY_HALF_LIFE_MS,
	FileUsageHistory,
} from "src/features/search/file/fileUsageHistory";

describe("ファイル使用履歴のスコアリング", () => {
	afterEach(() => {
		vi.restoreAllMocks();
	});

	it("設定された半減期によって最近の使用量を減衰します", () => {
		const now = FILE_USAGE_RECENCY_HALF_LIFE_MS * 2;
		const recent = calculateFileUsageScore({ count: 1, lastUsedAt: now }, now);
		const oneHalfLifeAgo = calculateFileUsageScore(
			{ count: 1, lastUsedAt: now - FILE_USAGE_RECENCY_HALF_LIFE_MS },
			now,
		);

		expect(oneHalfLifeAgo).toBeCloseTo(recent / 2, 8);
	});

	it("頻度を永遠に増加させることなく、繰り返しの使用に報いる", () => {
		const now = 1_000_000;
		const once = calculateFileUsageScore({ count: 1, lastUsedAt: now }, now);
		const often = calculateFileUsageScore(
			{ count: FILE_USAGE_MAX_FREQUENCY, score: FILE_USAGE_MAX_FREQUENCY, lastUsedAt: now },
			now,
		);
		const beyondCap = calculateFileUsageScore(
			{
				count: FILE_USAGE_MAX_FREQUENCY * 10,
				score: FILE_USAGE_MAX_FREQUENCY * 10,
				lastUsedAt: now,
			},
			now,
		);

		expect(often).toBeGreaterThan(once);
		expect(beyondCap).toBe(often);
		expect(often).toBeLessThanOrEqual(FILE_USAGE_MAX_FREQUENCY);
	});

	it("今後のタイムスタンプをクランプし、無効なレコードを拒否します", () => {
		const now = 1_000_000;

		expect(
			calculateFileUsageScore(
				{ count: 1, lastUsedAt: now + FILE_USAGE_RECENCY_HALF_LIFE_MS },
				now,
			),
		).toBe(calculateFileUsageScore({ count: 1, lastUsedAt: now }, now));
		expect(calculateFileUsageScore({ count: 0, lastUsedAt: now }, now)).toBe(0);
		expect(calculateFileUsageScore({ count: 1, lastUsedAt: Number.NaN }, now)).toBe(0);
	});

	it("最近繰り返し使った履歴は、古い累計回数より強くなります", async () => {
		vi.spyOn(logger, "error").mockImplementation(() => undefined);
		const app = { vault: { adapter: {}, getName: () => "test-vault" } } as unknown as App;
		const history = new FileUsageHistory(app);
		const day = 24 * 60 * 60 * 1000;
		for (let i = 0; i < 5; i++) history.record("habit.md", day * (20 + i));
		history.record("old.md", day);
		history.record("old.md", day * 24);
		history.record("habit.md", day * 24);
		expect(history.getScores(day * 24).get("habit.md")).toBeGreaterThan(
			history.getScores(day * 24).get("old.md") ?? 0,
		);
		await history.dispose();
	});

	it("IndexedDB が使用できない場合でもメモリ内の信号を維持します", async () => {
		const error = vi.spyOn(logger, "error").mockImplementation(() => undefined);
		const app = {
			vault: { adapter: {}, getName: () => "test-vault" },
		} as unknown as App;
		const history = new FileUsageHistory(app);

		history.record("notes/used.md", 1_000_000);

		expect(history.getScores(1_000_000).get("notes/used.md")).toBeGreaterThan(0);
		await history.dispose();

		// 使えないと分かった後の書き込みでは、同じエラーを繰り返し出さない。
		expect(error).toHaveBeenCalledTimes(1);
		expect(error).toHaveBeenCalledWith("File usage history is unavailable", expect.any(Error));
	});
});
