import { describe, expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { extractPrefecture, parseCourseDetailPage } from "./jalan-golf-parse.ts";

const fixture = readFileSync(join(import.meta.dir, "fixtures/jalan-gc00960-2026-09-15.html"), "utf8");

describe("extractPrefecture", () => {
	test("reads the leading prefecture after a 【住所】 label", () => {
		expect(extractPrefecture("【住所】千葉県テスト市1-1")).toBe("千葉県");
		expect(extractPrefecture("東京都港区")).toBe("東京都");
		expect(extractPrefecture("北海道札幌市")).toBe("北海道");
	});
});

describe("parseCourseDetailPage", () => {
	test("parses the calibrated fixture", () => {
		const rows = parseCourseDetailPage(fixture, "2026-09-15", "https://golf-jalan.net/gc00960/");
		expect(rows).toHaveLength(2);

		expect(rows[0]?.course.name).toBe("テストカントリークラブ");
		expect(rows[0]?.course.prefecture).toBe("千葉県");
		expect(rows[0]?.priceJpy).toBe(12000);
		expect(rows[0]?.basePrice).toBe(10000);
		expect(rows[0]?.mealIncluded).toBe(true);
		expect(rows[0]?.cartType).toBe("self");
		expect(rows[0]?.holes).toBe(18);
		expect(rows[0]?.numPlayers).toBe(2);
		expect(rows[0]?.url).toContain("https://golf-jalan.net/reserve/start/");
		expect(rows[0]?.taxIncluded).toBe("unknown");
		expect(rows[0]?.cartFeeJpy).toBe("unknown");

		expect(rows[1]?.mealIncluded).toBe(false);
		expect(rows[1]?.cartType).toBe("caddy");
		expect(rows[1]?.holes).toBe(9);
		expect(rows[1]?.priceJpy).toBe(8800);
	});

	test("throws when the capture date does not match --play-date", () => {
		expect(() => parseCourseDetailPage(fixture, "2026-09-16", "https://golf-jalan.net/gc00960/")).toThrow(
			/capture shows plans/,
		);
	});

	test("throws when the date heading is missing", () => {
		expect(() => parseCourseDetailPage("<html><h1 class='jsGoflPanelName'>X</h1></html>", "2026-09-15", undefined)).toThrow(
			/date-confirmation heading/,
		);
	});
});
