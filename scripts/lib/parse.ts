// Shared scrape helpers. Unknown stays unknown — never guess a cart type or
// meal flag from an unrelated substring.

import { type Maybe, UNKNOWN } from "./types.ts";

export function cartTypeFromText(text: string | undefined): Maybe<"self" | "caddy"> {
	if (!text) return UNKNOWN;
	if (text.includes("セルフ")) return "self";
	if (text.includes("キャディ")) return "caddy";
	return UNKNOWN;
}

/** 昼食なし / ランチなし must win over a bare 昼食/ランチ substring. */
export function mealIncludedFromText(text: string | undefined): Maybe<boolean> {
	if (!text) return UNKNOWN;
	if (text.includes("昼食なし") || text.includes("ランチなし")) return false;
	if (text.includes("昼食付") || text.includes("ランチ付")) return true;
	if (text.includes("昼食") || text.includes("ランチ")) return true;
	return UNKNOWN;
}

/**
 * Walk a few conventional JSON envelopes (`items` / `plans` / `results` /
 * `data.items`). Used as an unverified fallback by scrape parsers — callers
 * must still validate field names against a real capture.
 */
export function findItemsArray<T>(json: unknown): T[] {
	if (Array.isArray(json)) return json as T[];
	if (!json || typeof json !== "object") return [];
	const o = json as Record<string, unknown>;
	const nested = o.data && typeof o.data === "object" ? (o.data as Record<string, unknown>) : undefined;
	const candidates = [o.items, o.plans, o.results, nested?.items, nested?.plans];
	for (const c of candidates) if (Array.isArray(c)) return c as T[];
	return [];
}

/**
 * Distinguishes "parser didn't match this markup" from "no availability".
 * GDO may still emit []; other sources should treat this as a calibration miss.
 */
export function warnUnmatchedCapture(source: string, body: string, matchedCards: number, rows: number): void {
	if (rows > 0) return;
	if (body.trim().length < 50) return;
	process.stderr.write(
		`${source}: 0 usable rows (matched ${matchedCards} candidate nodes from ${body.length} bytes). ` +
			`Markup may not match this parser — do not treat as "no availability".\n`,
	);
}

/** Coerce a source play-date to YYYY-MM-DD; fall back rather than emit a bad ISO. */
export function coercePlayDate(raw: string | undefined, fallback: string): string {
	if (!raw) return fallback;
	if (/^\d{4}-\d{2}-\d{2}$/.test(raw)) return raw;
	const m = raw.match(/^(\d{4})[\/\-]?(\d{2})[\/\-]?(\d{2})$/);
	if (m) return `${m[1]}-${m[2]}-${m[3]}`;
	return fallback;
}
