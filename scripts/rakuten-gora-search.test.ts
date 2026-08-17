import { describe, expect, test } from "bun:test";
import { cartFeeIfPriceIdentityHolds, toNormalized, type GoraCourseItem, type GoraPlan } from "./rakuten-gora-search.ts";
import { UNKNOWN } from "./lib/types.ts";

const course: GoraCourseItem = {
	golfCourseId: 1,
	golfCourseName: "テストゴルフクラブ",
	prefecture: "長野県",
	reserveCalUrlPC: "https://gora.golf.rakuten.co.jp/golf-course/1/",
	cancelFee: "前日キャンセル有料",
};

function plan(over: Partial<GoraPlan> = {}): GoraPlan {
	return {
		planName: "平日セルフ",
		price: 11000,
		basePrice: 10000,
		salesTax: 1000,
		courseUseTax: 0,
		otherTax: 0,
		playerNumMin: 2,
		round: "1R",
		caddie: 0,
		lunch: 1,
		callInfo: { playDate: "20260915", stockCount: 3, reservePageUrlPC: "https://gora.golf.rakuten.co.jp/reserve/1" },
		...over,
	};
}

describe("cartFeeIfPriceIdentityHolds", () => {
	test("is 0 when price equals the tax breakdown", () => {
		expect(cartFeeIfPriceIdentityHolds(plan())).toBe(0);
		expect(cartFeeIfPriceIdentityHolds(plan({ otherTax: undefined }))).toBe(0);
	});

	test("stays unknown when the identity fails or components are missing", () => {
		expect(cartFeeIfPriceIdentityHolds(plan({ price: 15000 }))).toBe(UNKNOWN);
		expect(cartFeeIfPriceIdentityHolds(plan({ basePrice: undefined }))).toBe(UNKNOWN);
	});
});

describe("toNormalized", () => {
	test("coerces compact playDate and only marks cart fee 0 on identity", () => {
		const ok = toNormalized(course, plan(), "2026-09-15");
		expect(ok?.playDate).toBe("2026-09-15");
		expect(ok?.cartFeeJpy).toBe(0);
		expect(ok?.taxIncluded).toBe(true);
		expect(ok?.holes).toBe(18);
		expect(ok?.availability).toBe(true);

		const mismatch = toNormalized(course, plan({ price: 15000 }), "2026-09-15");
		expect(mismatch?.cartFeeJpy).toBe(UNKNOWN);
		expect(mismatch?.priceJpy).toBe(15000);
	});
});
