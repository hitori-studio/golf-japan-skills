import { describe, expect, test } from "bun:test";
import { golfTotal, normalizeCourseName, parseJapaneseDateToIso, parseYen } from "./format.ts";
import { UNKNOWN } from "./types.ts";

describe("parseYen", () => {
	test("pulls the first integer amount", () => {
		expect(parseYen("¥12,000")).toBe(12000);
		expect(parseYen("(総額8,800円)")).toBe(8800);
		expect(parseYen("なし")).toBeNull();
	});
});

describe("golfTotal", () => {
	test("only resolves when tax-in and cart fee are known", () => {
		expect(golfTotal(10000, 0, true)).toBe(10000);
		expect(golfTotal(10000, 2000, true)).toBe(12000);
		expect(golfTotal(10000, UNKNOWN, true)).toBe(UNKNOWN);
		expect(golfTotal(10000, 0, UNKNOWN)).toBe(UNKNOWN);
		expect(golfTotal(10000, 0, false)).toBe(UNKNOWN);
	});
});

describe("normalizeCourseName", () => {
	test("strips facility suffixes and width/case", () => {
		expect(normalizeCourseName("テストカントリークラブ")).toBe("テスト");
		expect(normalizeCourseName("テストゴルフ倶楽部")).toBe("テスト");
		expect(normalizeCourseName("Test Golf Club")).toBe("TEST");
		expect(normalizeCourseName("あ")).toBeUndefined();
	});
});

describe("parseJapaneseDateToIso", () => {
	const now = new Date("2026-08-17T03:00:00Z"); // 12:00 JST on 17 Aug

	test("parses month/day fragments in the current year", () => {
		expect(parseJapaneseDateToIso("9月15日", 2026, now)).toBe("2026-09-15");
		expect(parseJapaneseDateToIso("9/1(火)", 2026, now)).toBe("2026-09-01");
	});

	test("rolls into next year when the date is more than ~2 months past", () => {
		expect(parseJapaneseDateToIso("1月5日", 2026, now)).toBe("2027-01-05");
	});

	test("keeps a date within the last two months", () => {
		expect(parseJapaneseDateToIso("7月15日", 2026, now)).toBe("2026-07-15");
	});

	test("returns undefined on garbage", () => {
		expect(parseJapaneseDateToIso("来週", 2026, now)).toBeUndefined();
		expect(parseJapaneseDateToIso("13月1日", 2026, now)).toBeUndefined();
	});
});
