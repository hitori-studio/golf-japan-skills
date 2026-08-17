import { describe, expect, test } from "bun:test";
import { areaCodeForPrefecture, normalizePrefecture } from "./prefecture.ts";

describe("normalizePrefecture", () => {
	test("maps 県/都/府/English to a short canonical name", () => {
		expect(normalizePrefecture("千葉県")).toBe("千葉");
		expect(normalizePrefecture("千葉")).toBe("千葉");
		expect(normalizePrefecture("Chiba")).toBe("千葉");
		expect(normalizePrefecture("東京都")).toBe("東京");
		expect(normalizePrefecture("東京")).toBe("東京");
		expect(normalizePrefecture("tokyo")).toBe("東京");
		expect(normalizePrefecture("北海道")).toBe("北海道");
		expect(normalizePrefecture("大阪府")).toBe("大阪");
		expect(normalizePrefecture("京都府")).toBe("京都");
	});

	test("does not guess", () => {
		expect(normalizePrefecture("関東")).toBeUndefined();
		expect(normalizePrefecture("")).toBeUndefined();
	});
});

describe("areaCodeForPrefecture", () => {
	test("returns GORA areaCode 1–47", () => {
		expect(areaCodeForPrefecture("北海道")).toBe("1");
		expect(areaCodeForPrefecture("東京")).toBe("13");
		expect(areaCodeForPrefecture("長野県")).toBe("20");
		expect(areaCodeForPrefecture("沖縄")).toBe("47");
		expect(areaCodeForPrefecture("nowhere")).toBeUndefined();
	});
});
