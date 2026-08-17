// Normalized cross-source tee-time contract — the single shared shape every
// provider emits and every consumer (compare) reads.
//
// Design rules (do not weaken):
// - Unknown facts stay the literal "unknown", NEVER 0/empty/defaulted. A
//   missing cart fee is not a confirmed no-extra-fee; a missing cancellation
//   policy is not "free cancellation"; missing numPlayers/holes are never
//   guessed (not "assume 1 player" / "assume 18 holes").
// - `priceJpy` is the price for this listing and is always present. It is
//   the only field guaranteed comparable across sources, so it is the
//   ranking key when a true delivered total cannot be computed.
// - Golf courses have NO barcode-equivalent universal identifier. Cross-
//   source course matching (see normalizeCourseName in format.ts) is a
//   heuristic, lossy transform over natural-language names — weaker than
//   kakaku-jp's exact JAN/model identity. Never auto-merge or sum prices
//   across a matched group; only present them side by side for human review.
// - This contract is for PRICE RESEARCH only. `url` is informational — no
//   script in this skill may submit a booking form or handle payment info.

export const UNKNOWN = "unknown" as const;
export type Unknown = typeof UNKNOWN;
export type Maybe<T> = T | Unknown;

export function isKnown<T>(v: Maybe<T>): v is T {
	return v !== UNKNOWN;
}

export const SOURCES = ["gora", "jalan", "gdo", "pgm", "accordia"] as const;
export type Source = (typeof SOURCES)[number];
const SOURCE_SET = new Set<string>(SOURCES);

export interface CourseIdentifiers {
	/** Course/facility name exactly as published by the source — required. */
	name: string;
	/** Source-native course/facility id (e.g. GORA golfCourseId). */
	sourceId?: string;
	prefecture?: string;
	address?: string;
	lat?: number;
	lng?: number;
}

export interface NormalizedTeeTime {
	source: Source;
	course: CourseIdentifiers;
	/** Plan/listing title as published (e.g. "平日セルフプラン 昼食付"). */
	title: string;
	/** Canonical listing/search-result URL, absolute, https. Informational
	 * only — never used to submit a booking. */
	url: string;
	/** Play date, ISO YYYY-MM-DD. Always known (a required search input). */
	playDate: string;
	/** Tee-off time, "HH:MM" 24h. */
	startTime: Maybe<string>;
	/** Minimum party size for this listing (e.g. a "2-some guarantee"). */
	numPlayers: Maybe<number>;
	holes: Maybe<9 | 18>;
	/** セルフ (self) vs キャディ付 (caddy). */
	cartType: Maybe<"self" | "caddy">;
	/** Lunch/meal included in the listed price. */
	mealIncluded: Maybe<boolean>;
	/** Total price for this listing in JPY. Always known. */
	priceJpy: number;
	/** true when priceJpy is a from/minimum price (e.g. Accordia's static plan
	 * listing before a specific date is searched), not one bookable slot's
	 * exact price. Omitted/false = an exact, date-specific price. */
	priceIsFrom?: boolean;
	/** Ex-tax base green fee, when broken out separately from priceJpy. */
	basePrice: Maybe<number>;
	/** ゴルフ場利用税 (prefectural golf-course-use tax) — golf-specific, no
	 * e-commerce analog. */
	courseUseTax: Maybe<number>;
	consumptionTax: Maybe<number>;
	otherTax: Maybe<number>;
	/** ADDITIONAL cart fee not already folded into priceJpy. 0 = confirmed no
	 * extra fee; unknown = not known (never assume 0). */
	cartFeeJpy: Maybe<number>;
	/** true = priceJpy already includes courseUseTax + consumption tax. */
	taxIncluded: Maybe<boolean>;
	cancellationPolicy: Maybe<string>;
	/** false = explicitly sold out / no availability for this slot. */
	availability: Maybe<boolean>;
	/** ISO-8601 timestamp of when this row was fetched. */
	fetchedAt: string;
	/** Original source payload for this single row, for auditing. */
	raw: unknown;
}

/** Runtime guard: reject malformed rows early with a clear message. */
export function assertNormalizedTeeTime(v: unknown, ctx: string): asserts v is NormalizedTeeTime {
	const p = v as Partial<NormalizedTeeTime>;
	if (!p || typeof p !== "object") throw new Error(`${ctx}: not an object`);
	if (!p.source || !SOURCE_SET.has(p.source)) {
		throw new Error(`${ctx}: source must be one of ${SOURCES.join(", ")}`);
	}
	if (!p.course || typeof p.course.name !== "string" || !p.course.name) {
		throw new Error(`${ctx}: missing course.name`);
	}
	if (typeof p.title !== "string") throw new Error(`${ctx}: missing title`);
	if (typeof p.url !== "string" || !/^https:\/\//i.test(p.url)) {
		throw new Error(`${ctx}: url must be an absolute https URL`);
	}
	if (typeof p.playDate !== "string" || !/^\d{4}-\d{2}-\d{2}$/.test(p.playDate)) {
		throw new Error(`${ctx}: playDate must be YYYY-MM-DD`);
	}
	if (typeof p.priceJpy !== "number" || !Number.isFinite(p.priceJpy) || p.priceJpy < 0) {
		throw new Error(`${ctx}: priceJpy must be a non-negative finite number`);
	}
}
