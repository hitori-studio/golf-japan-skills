import { describe, expect, test } from "bun:test";
import { applyPlayerFilter, build } from "./compare.ts";
import { UNKNOWN, type NormalizedTeeTime } from "./lib/types.ts";

function row(over: Partial<NormalizedTeeTime> & Pick<NormalizedTeeTime, "source" | "course" | "priceJpy">): NormalizedTeeTime {
	return {
		title: "plan",
		url: "https://example.com/x",
		playDate: "2026-09-15",
		startTime: UNKNOWN,
		numPlayers: UNKNOWN,
		holes: 18,
		cartType: "self",
		mealIncluded: UNKNOWN,
		basePrice: UNKNOWN,
		courseUseTax: UNKNOWN,
		consumptionTax: UNKNOWN,
		otherTax: UNKNOWN,
		cartFeeJpy: UNKNOWN,
		taxIncluded: UNKNOWN,
		cancellationPolicy: UNKNOWN,
		availability: true,
		fetchedAt: "2026-08-17T00:00:00.000Z",
		raw: {},
		...over,
	};
}

describe("build", () => {
	test("ranks comparable totals separately from provisional and sold-out", () => {
		const report = build(
			[
				row({ source: "gora", course: { name: "Aゴルフクラブ", prefecture: "千葉県" }, priceJpy: 12000, cartFeeJpy: 0, taxIncluded: true }),
				row({ source: "jalan", course: { name: "Aカントリークラブ", prefecture: "千葉" }, priceJpy: 8000 }),
				row({
					source: "gora",
					course: { name: "Bゴルフ場", prefecture: "東京" },
					priceJpy: 5000,
					cartFeeJpy: 0,
					taxIncluded: true,
					availability: false,
				}),
			],
			undefined,
		);
		expect(report.counts).toEqual({ total: 3, comparable: 1, provisional: 1, unavailable: 1 });
		expect(report.comparable[0]?.teeTime.course.name).toBe("Aゴルフクラブ");
		expect(report.provisional[0]?.teeTime.priceJpy).toBe(8000);
		expect(report.unavailable).toHaveLength(1);
	});

	test("groups the same course across 千葉 / 千葉県 after name suffix strip", () => {
		const report = build(
			[
				row({ source: "gora", course: { name: "テストゴルフクラブ", prefecture: "千葉県" }, priceJpy: 12000 }),
				row({ source: "jalan", course: { name: "テストカントリークラブ", prefecture: "Chiba" }, priceJpy: 11000 }),
			],
			undefined,
		);
		expect(report.possibleSameCourse).toHaveLength(1);
		expect(report.possibleSameCourse[0]?.key).toBe("course:千葉:テスト");
		expect(report.possibleSameCourse[0]?.sources.sort()).toEqual(["gora", "jalan"]);
	});

	test("does not group sold-out rows into possibleSameCourse", () => {
		const report = build(
			[
				row({ source: "gora", course: { name: "テストゴルフクラブ", prefecture: "千葉" }, priceJpy: 12000, availability: false }),
				row({ source: "jalan", course: { name: "テストゴルフクラブ", prefecture: "千葉" }, priceJpy: 11000 }),
			],
			undefined,
		);
		expect(report.possibleSameCourse).toHaveLength(0);
	});

	test("--top slices comparable and provisional separately", () => {
		const rows = [1, 2, 3].flatMap((n) => [
			row({
				source: "gora",
				course: { name: `C${n}`, prefecture: "東京" },
				priceJpy: n * 1000,
				cartFeeJpy: 0,
				taxIncluded: true,
			}),
			row({ source: "jalan", course: { name: `P${n}`, prefecture: "東京" }, priceJpy: n * 1000 }),
		]);
		const report = build(rows, 2);
		expect(report.comparable).toHaveLength(2);
		expect(report.provisional).toHaveLength(2);
		expect(report.counts.comparable).toBe(3);
		expect(report.counts.provisional).toBe(3);
	});
});

describe("applyPlayerFilter", () => {
	test("drops rows whose known minimum party size exceeds the party", () => {
		const rows = [
			row({ source: "gora", course: { name: "A" }, priceJpy: 1, numPlayers: 4 }),
			row({ source: "gora", course: { name: "B" }, priceJpy: 1, numPlayers: 2 }),
			row({ source: "jalan", course: { name: "C" }, priceJpy: 1, numPlayers: UNKNOWN }),
		];
		const kept = applyPlayerFilter(rows, 2).map((r) => r.course.name);
		expect(kept).toEqual(["B", "C"]);
	});
});
