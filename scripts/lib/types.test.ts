import { describe, expect, test } from "bun:test";
import { assertNormalizedTeeTime, UNKNOWN, type NormalizedTeeTime } from "./types.ts";

function row(over: Partial<NormalizedTeeTime> = {}): NormalizedTeeTime {
	return {
		source: "gora",
		course: { name: "テストCC" },
		title: "plan",
		url: "https://example.com/x",
		playDate: "2026-09-15",
		startTime: UNKNOWN,
		numPlayers: UNKNOWN,
		holes: UNKNOWN,
		cartType: UNKNOWN,
		mealIncluded: UNKNOWN,
		priceJpy: 10000,
		basePrice: UNKNOWN,
		courseUseTax: UNKNOWN,
		consumptionTax: UNKNOWN,
		otherTax: UNKNOWN,
		cartFeeJpy: UNKNOWN,
		taxIncluded: UNKNOWN,
		cancellationPolicy: UNKNOWN,
		availability: UNKNOWN,
		fetchedAt: "2026-08-17T00:00:00.000Z",
		raw: {},
		...over,
	};
}

describe("assertNormalizedTeeTime", () => {
	test("accepts a well-formed row", () => {
		expect(() => assertNormalizedTeeTime(row(), "t")).not.toThrow();
	});

	test("rejects bad source, url, date, and negative price", () => {
		expect(() => assertNormalizedTeeTime(row({ source: "ebay" as never }), "t")).toThrow(/source/);
		expect(() => assertNormalizedTeeTime(row({ url: "http://example.com/x" }), "t")).toThrow(/https/);
		expect(() => assertNormalizedTeeTime(row({ playDate: "20260915" }), "t")).toThrow(/playDate/);
		expect(() => assertNormalizedTeeTime(row({ priceJpy: -1 }), "t")).toThrow(/priceJpy/);
	});
});
