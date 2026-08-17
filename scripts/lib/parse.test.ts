import { describe, expect, test } from "bun:test";
import { cartTypeFromText, coercePlayDate, findItemsArray, mealIncludedFromText } from "./parse.ts";
import { UNKNOWN } from "./types.ts";

describe("mealIncludedFromText", () => {
	test("昼食なし wins over a 昼食 substring", () => {
		expect(mealIncludedFromText("昼食なし・セルフ")).toBe(false);
		expect(mealIncludedFromText("昼食付き")).toBe(true);
		expect(mealIncludedFromText("ランチ付")).toBe(true);
		expect(mealIncludedFromText("セルフのみ")).toBe(UNKNOWN);
	});
});

describe("cartTypeFromText", () => {
	test("maps セルフ / キャディ", () => {
		expect(cartTypeFromText("セルフプレー")).toBe("self");
		expect(cartTypeFromText("キャディ付")).toBe("caddy");
		expect(cartTypeFromText("カート乗用")).toBe(UNKNOWN);
	});
});

describe("findItemsArray", () => {
	test("walks common envelopes", () => {
		expect(findItemsArray([{ a: 1 }])).toEqual([{ a: 1 }]);
		expect(findItemsArray({ items: [{ a: 1 }] })).toEqual([{ a: 1 }]);
		expect(findItemsArray({ data: { plans: [{ a: 1 }] } })).toEqual([{ a: 1 }]);
		expect(findItemsArray({ nope: true })).toEqual([]);
	});
});

describe("coercePlayDate", () => {
	test("normalizes compact and slashed dates", () => {
		expect(coercePlayDate("2026-09-15", "2026-01-01")).toBe("2026-09-15");
		expect(coercePlayDate("20260915", "2026-01-01")).toBe("2026-09-15");
		expect(coercePlayDate("2026/09/15", "2026-01-01")).toBe("2026-09-15");
		expect(coercePlayDate("soon", "2026-01-01")).toBe("2026-01-01");
	});
});
