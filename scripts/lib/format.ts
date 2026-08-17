// Small parsing/formatting helpers shared across providers.

import { isKnown, type Maybe, UNKNOWN } from "./types.ts";

/** Extract the first integer yen amount from a string like "¥39,600" / "39600円". */
export function parseYen(text: string | null | undefined): number | null {
	if (!text) return null;
	const m = text.replace(/[，]/g, ",").match(/([0-9][0-9,]*)/);
	if (!m) return null;
	const n = Number(m[1].replace(/,/g, ""));
	return Number.isFinite(n) ? n : null;
}

/** Format a Maybe<number> yen value for display. */
export function yen(v: Maybe<number>): string {
	return isKnown(v) ? `¥${v.toLocaleString("en-US")}` : "unknown";
}

export function nowIso(): string {
	return new Date().toISOString();
}

/** Validate an ISO play-date string (YYYY-MM-DD). */
export function isValidPlayDate(s: string | undefined): s is string {
	return typeof s === "string" && /^\d{4}-\d{2}-\d{2}$/.test(s);
}

/** Calendar Y/M/D in Japan Standard Time (UTC+9). */
function jstYmd(d: Date): { y: number; m: number; day: number } {
	const shifted = new Date(d.getTime() + 9 * 60 * 60 * 1000);
	return { y: shifted.getUTCFullYear(), m: shifted.getUTCMonth() + 1, day: shifted.getUTCDate() };
}

/**
 * Parse a scraped Japanese date fragment like "9/1(火)" or "9月1日" into an
 * ISO date, using refYear as the year (scraped listings rarely repeat the
 * year). Rolls into refYear+1 if the resulting date would be more than ~2
 * months in the past relative to `now` (JST) — sites list a rolling window
 * that can cross a year boundary. Returns undefined on any unparseable input
 * rather than guessing. Pass `now` in tests to avoid depending on the clock.
 */
export function parseJapaneseDateToIso(
	text: string,
	refYear: number,
	now: Date = new Date(),
): string | undefined {
	const m = text.match(/(\d{1,2})\s*[\/月]\s*(\d{1,2})/);
	if (!m) return undefined;
	const month = Number(m[1]);
	const day = Number(m[2]);
	if (month < 1 || month > 12 || day < 1 || day > 31) return undefined;
	let year = refYear;
	const { y: nowY, m: nowM, day: nowD } = jstYmd(now);
	const twoMonthsAgoMonth = nowM - 2;
	const agoY = twoMonthsAgoMonth >= 1 ? nowY : nowY - 1;
	const agoM = twoMonthsAgoMonth >= 1 ? twoMonthsAgoMonth : twoMonthsAgoMonth + 12;
	if (year < agoY || (year === agoY && (month < agoM || (month === agoM && day < nowD)))) {
		year += 1;
	}
	const mm = String(month).padStart(2, "0");
	const dd = String(day).padStart(2, "0");
	return `${year}-${mm}-${dd}`;
}

/**
 * Comparable delivered total for cross-source ranking.
 *
 * Returns a number ONLY when the row is genuinely comparable:
 *   - price is tax-INCLUDED (taxIncluded === true), and
 *   - the cart fee is known (a number; 0 = confirmed no extra fee is fine).
 *
 * Any other combination (tax excluded, tax unknown, cart fee unknown) yields
 * UNKNOWN, so the row falls into the provisional group instead of being
 * ranked on a raw, non-comparable listing price.
 */
export function golfTotal(
	priceJpy: number,
	cartFeeJpy: Maybe<number>,
	taxIncluded: Maybe<boolean>,
): Maybe<number> {
	if (taxIncluded !== true) return UNKNOWN;
	if (!isKnown(cartFeeJpy)) return UNKNOWN;
	return priceJpy + cartFeeJpy;
}

// Longest-first so a longer suffix (e.g. "ゴルフ倶楽部") is stripped before a
// shorter one that could be a substring of it, and repeated stripping still
// terminates cleanly.
const COURSE_SUFFIXES = [
	"カントリークラブ",
	"カンツリークラブ",
	"ゴルフ倶楽部",
	"ゴルフクラブ",
	"パブリックコース",
	"ゴルフ場",
	"COUNTRY CLUB",
	"GOLF CLUB",
	"CC",
	"GC",
];

function toHankaku(s: string): string {
	// Fullwidth alnum → halfwidth; fullwidth space → regular space.
	return s
		.replace(/[Ａ-Ｚａ-ｚ０-９]/g, (c) => String.fromCharCode(c.charCodeAt(0) - 0xfee0))
		.replace(/　/g, " ");
}

/**
 * Normalize a golf course name for identity comparison across sources.
 * Conservative — used only as an exact-key grouping input, and even then the
 * grouping it feeds is a HEURISTIC, not a guaranteed identity (see
 * scripts/lib/types.ts). Strips common facility-type suffixes, normalizes
 * width/case/whitespace. Returns undefined if the remaining core is too
 * short/generic to trust (< 2 chars).
 */
export function normalizeCourseName(name: string | undefined): string | undefined {
	if (!name) return undefined;
	let s = toHankaku(name).trim();

	let stripped = true;
	while (stripped) {
		stripped = false;
		for (const suf of COURSE_SUFFIXES) {
			const re = new RegExp(`${suf}$`, "i");
			if (re.test(s.trim())) {
				s = s.trim().replace(re, "").trim();
				stripped = true;
			}
		}
	}

	s = s.toUpperCase().replace(/[\s　・\-_/]+/g, "");
	return s.length >= 2 ? s : undefined;
}
