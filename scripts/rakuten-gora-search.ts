#!/usr/bin/env bun
// Rakuten GORA (楽天GORA) — official golf course reservation API, part of
// Rakuten Web Service (same developer program as Rakuten Ichiba).
// Docs: https://webservice.rakuten.co.jp/documentation/gora-plan-search and
// .../gora-golf-course-search — CALIBRATED against a real live response
// (2026-08-17, GoraPlanSearch, areaCode=20 Nagano) after two real bugs were
// found and fixed:
//   1. Endpoint host was wrong (guessed app.rakuten.co.jp/services/api/...;
//      the real host is openapi.rakuten.co.jp/engine/api/..., same pattern
//      as the Ichiba API) — was returning "wrong_parameter" for everything.
//   2. Response shape is far more nested than assumed: NOT a flat plan
//      array. It's classic-style `Items: [{ Item: <course> }]`, and each
//      course's `planInfo: [{ plan: <plan> }]` holds the actual plans, each
//      plan carrying its own nested `callInfo` (singular object, not an
//      array — holds just the requested playDate's stock/booking info).
//
// Auth: applicationId + accessKey, same Rakuten Developer account as
// kakaku-jp's Ichiba integration — env.ts's loadSecrets() falls back to
// ~/.local/secrets/kakaku-jp.env automatically, so try reusing those
// credentials first. Also note: Rakuten apps can have an IP allowlist
// ("Allowed IP addresses") configured in the dashboard — a request from an
// unlisted IP fails with `403 CLIENT_IP_NOT_ALLOWED`, a DIFFERENT error from
// a bad/missing credential. If you see that, add your current egress IP (or
// remove the restriction) at https://webservice.rakuten.co.jp/.
//
// Real GoraPlanSearch plan fields worth knowing (see toNormalized() below
// for the full mapping):
//   - `round` is a STRING like "1R" (18 holes) or "0.5R" (9 holes), not a
//     hole-count number. Anything else (e.g. "1.5R" for a 27-hole plan)
//     doesn't fit our 9|18 union and stays unknown rather than guessed.
//   - `caddie` is 0/1 (self/caddy) — best-effort mapping, only ever observed
//     as 0 in live sampling so far; verify if a caddy-inclusive course turns
//     up wrong.
//   - `lunch` is 0/1 (not included/included), matching the documented enum.
//   - Stock/availability lives in `plan.callInfo.stockCount` — a real
//     per-date booking URL is in `plan.callInfo.reservePageUrlPC`.
//   - `startTimeZone` was empty in every sampled plan; real start-time hints
//     (when present) live as free text inside `plan.other`, not parsed here
//     — too unstructured to extract reliably, so startTime stays unknown.
//   - The course-level `cancelFee` free-text field is real, present data (not
//     a guess), so it's surfaced directly as `cancellationPolicy`.
//
// Two-step search:
//   1. If --course is given, GoraGolfCourseSearch resolves candidate
//      golfCourseIds (top 5) by keyword [+ areaCode].
//   2. GoraPlanSearch runs for --play-date, once per resolved course id (if
//      any), else directly by --area-code/--keyword.
//
// Usage:
//   bun scripts/rakuten-gora-search.ts --play-date YYYY-MM-DD
//        [--course "<name>"] [--area-code N | --prefecture NAME]
//        [--keyword "<text>"] [--min N --max N] [--hits N] [--page N] [--cache] [--ttl SEC]

import { die, emitNormalized, intFlag, parseArgs, run } from "./lib/args.ts";
import { DEFAULT_TTL_SEC, defaultCachePath, makeCacheKey, ResultCache } from "./lib/cache.ts";
import { optionalEnv, requireEnv } from "./lib/env.ts";
import { isValidPlayDate, nowIso } from "./lib/format.ts";
import { politeFetch, sleep } from "./lib/http.ts";
import { coercePlayDate } from "./lib/parse.ts";
import { areaCodeForPrefecture } from "./lib/prefecture.ts";
import { type Maybe, type NormalizedTeeTime, UNKNOWN } from "./lib/types.ts";

/** GORA guidance is ~1 request/second per developer ID. */
const GORA_MIN_INTERVAL_MS = 1100;

const DEFAULT_COURSE_SEARCH_ENDPOINT =
	"https://openapi.rakuten.co.jp/engine/api/Gora/GoraGolfCourseSearch/20170623";
const DEFAULT_PLAN_SEARCH_ENDPOINT =
	"https://openapi.rakuten.co.jp/engine/api/Gora/GoraPlanSearch/20170623";

interface GoraCallInfo {
	playDate?: string;
	stockStatus?: number;
	stockCount?: number;
	reservePageUrlPC?: string;
	reservePageUrlMobile?: string;
}

export interface GoraPlan {
	planId?: number;
	planName?: string;
	price?: number;
	basePrice?: number;
	salesTax?: number;
	courseUseTax?: number;
	otherTax?: number;
	playerNumMin?: number;
	playerNumMax?: number;
	startTimeZone?: string;
	round?: string; // e.g. "1R" (18H), "0.5R" (9H)
	caddie?: number; // 0 = self, 1 = caddy (best-effort — only 0 observed live)
	lunch?: number; // 0 = not included, 1 = included
	other?: string; // free-text notes; may contain start-time hints, not parsed
	callInfo?: GoraCallInfo;
}

export interface GoraCourseItem {
	golfCourseId?: number;
	golfCourseName?: string;
	prefecture?: string;
	reserveCalUrlPC?: string;
	cancelFee?: string;
	planInfo?: { plan?: GoraPlan }[];
}

interface GoraCourseSearchItem {
	golfCourseId?: number;
	golfCourseName?: string;
	prefecture?: string;
}

/** Classic Rakuten wrapper: { Items: [{ Item: <row> }] } (also tolerates a
 * lowercase/unwrapped variant). Same pattern as kakaku-jp's Ichiba client. */
function unwrapItems<T>(json: Record<string, unknown>): T[] {
	const arr = (json.Items ?? json.items) as unknown[] | undefined;
	if (!Array.isArray(arr)) return [];
	return arr.map((el) => {
		const o = el as Record<string, unknown>;
		return (o.Item ?? o.item ?? o) as T;
	});
}

let goraCalls = 0;

async function callGora(endpoint: string, params: Record<string, string>): Promise<Record<string, unknown>> {
	if (goraCalls > 0) await sleep(GORA_MIN_INTERVAL_MS);
	goraCalls++;
	const url = new URL(endpoint);
	for (const [k, v] of Object.entries(params)) url.searchParams.set(k, v);
	const res = await politeFetch(url.toString(), { headers: { Accept: "application/json" } });
	let json: Record<string, unknown>;
	try {
		json = JSON.parse(res.body) as Record<string, unknown>;
	} catch {
		die(`Rakuten GORA returned non-JSON (HTTP ${res.status}): ${res.body.slice(0, 200)}`);
	}
	const errors = json.errors as { errorCode?: number; errorMessage?: string } | undefined;
	if (!res.ok || json.error || errors) {
		die(
			`Rakuten GORA API error (HTTP ${res.status}): ${json.error ?? errors?.errorCode ?? ""} ` +
				`${json.error_description ?? errors?.errorMessage ?? res.body.slice(0, 200)}`,
		);
	}
	return json;
}

function holesFromRound(round: string | undefined): Maybe<9 | 18> {
	if (!round) return UNKNOWN;
	const n = Number.parseFloat(round);
	if (n === 0.5) return 9;
	if (n === 1) return 18;
	return UNKNOWN; // e.g. "1.5R" (27 holes) doesn't fit the 9|18 union.
}

/**
 * cartFeeJpy is 0 only when this plan's price identity holds
 * (price === base + salesTax + courseUseTax + otherTax). Missing otherTax is
 * treated as 0 for the arithmetic only. If the identity fails or required
 * components are missing, cart fee stays unknown so compare.ts will not put
 * the row in the Comparable bucket.
 */
export function cartFeeIfPriceIdentityHolds(plan: GoraPlan): Maybe<number> {
	if (
		typeof plan.price !== "number" ||
		typeof plan.basePrice !== "number" ||
		typeof plan.salesTax !== "number" ||
		typeof plan.courseUseTax !== "number"
	) {
		return UNKNOWN;
	}
	const other = typeof plan.otherTax === "number" ? plan.otherTax : 0;
	return plan.price === plan.basePrice + plan.salesTax + plan.courseUseTax + other ? 0 : UNKNOWN;
}

export function toNormalized(course: GoraCourseItem, plan: GoraPlan, fallbackDate: string): NormalizedTeeTime | null {
	if (typeof plan.price !== "number" || !course.golfCourseName) return null;
	const mealIncluded: Maybe<boolean> = plan.lunch === 1 ? true : plan.lunch === 0 ? false : UNKNOWN;
	const cartType: Maybe<"self" | "caddy"> =
		plan.caddie === 1 ? "caddy" : plan.caddie === 0 ? "self" : UNKNOWN;
	const stockCount = plan.callInfo?.stockCount;
	const availability: Maybe<boolean> = typeof stockCount === "number" ? stockCount > 0 : UNKNOWN;
	const url =
		plan.callInfo?.reservePageUrlPC ??
		course.reserveCalUrlPC ??
		`https://gora.golf.rakuten.co.jp/golf-course/${course.golfCourseId ?? ""}/`;

	return {
		source: "gora",
		course: {
			name: course.golfCourseName,
			sourceId: course.golfCourseId !== undefined ? String(course.golfCourseId) : undefined,
			prefecture: course.prefecture,
		},
		title: plan.planName ?? course.golfCourseName,
		url,
		playDate: coercePlayDate(plan.callInfo?.playDate, fallbackDate),
		startTime: UNKNOWN, // startTimeZone observed empty; hints only in free-text `other`.
		numPlayers: typeof plan.playerNumMin === "number" ? plan.playerNumMin : UNKNOWN,
		holes: holesFromRound(plan.round),
		cartType,
		mealIncluded,
		priceJpy: plan.price,
		basePrice: typeof plan.basePrice === "number" ? plan.basePrice : UNKNOWN,
		courseUseTax: typeof plan.courseUseTax === "number" ? plan.courseUseTax : UNKNOWN,
		consumptionTax: typeof plan.salesTax === "number" ? plan.salesTax : UNKNOWN,
		otherTax: typeof plan.otherTax === "number" ? plan.otherTax : UNKNOWN,
		cartFeeJpy: cartFeeIfPriceIdentityHolds(plan),
		taxIncluded: true, // GORA `price` is the billed tax-in total; cart fee still gates Comparable.
		cancellationPolicy: course.cancelFee ?? UNKNOWN, // real free-text policy, not a guess.
		availability,
		fetchedAt: nowIso(),
		raw: { course: { ...course, planInfo: undefined }, plan },
	};
}

async function resolveCourseIds(
	appId: string,
	accessKey: string,
	courseName: string,
	areaCode: string | undefined,
): Promise<string[]> {
	const endpoint = optionalEnv("RAKUTEN_GORA_COURSE_ENDPOINT") ?? DEFAULT_COURSE_SEARCH_ENDPOINT;
	const json = await callGora(endpoint, {
		applicationId: appId,
		accessKey,
		format: "json",
		keyword: courseName,
		...(areaCode ? { areaCode } : {}),
	});
	const courses = unwrapItems<GoraCourseSearchItem>(json);
	return courses
		.map((c) => c.golfCourseId)
		.filter((id): id is number => typeof id === "number")
		.slice(0, 5)
		.map(String);
}

async function main(): Promise<void> {
	const args = parseArgs(process.argv.slice(2));
	const playDate = args.flags["play-date"];
	if (!isValidPlayDate(playDate)) {
		die(
			"usage: rakuten-gora-search.ts --play-date YYYY-MM-DD [--course NAME] [--area-code N | --prefecture NAME] " +
				"[--keyword TEXT] [--min N --max N --hits N --page N --cache]",
		);
	}

	const appId = requireEnv("RAKUTEN_APP_ID", "Register an app at https://webservice.rakuten.co.jp/ .");
	const accessKey = requireEnv(
		"RAKUTEN_ACCESS_KEY",
		"Access key is required alongside the application id.",
	);
	const planEndpoint = optionalEnv("RAKUTEN_GORA_PLAN_ENDPOINT") ?? DEFAULT_PLAN_SEARCH_ENDPOINT;

	const course = args.flags.course;
	const prefecture = args.flags.prefecture;
	let areaCode: string | undefined = args.flags["area-code"];
	if (!areaCode && prefecture) {
		areaCode = areaCodeForPrefecture(prefecture);
		if (!areaCode) die(`unknown --prefecture "${prefecture}". Use a Japanese name (長野, 東京都, …) or --area-code 1-47.`);
	}
	const keyword = args.flags.keyword;
	const hits = intFlag(args, "hits") ?? 30;
	const page = intFlag(args, "page") ?? 1;
	const min = intFlag(args, "min");
	const max = intFlag(args, "max");

	const cacheKey = makeCacheKey("gora", { playDate, course, areaCode, prefecture, keyword, hits, page, min, max });
	const useCache = args.bools.has("cache");
	const ttl = intFlag(args, "ttl") ?? DEFAULT_TTL_SEC;
	const cache = useCache ? new ResultCache(defaultCachePath()) : null;
	if (cache) {
		const hit = cache.get(cacheKey, ttl);
		if (hit) {
			emitNormalized(hit);
			cache.close();
			return;
		}
	}

	let courseIds: (string | undefined)[] = [undefined];
	if (course) {
		const resolved = await resolveCourseIds(appId, accessKey, course, areaCode);
		if (resolved.length === 0) {
			die(`No GORA course matched "${course}"${areaCode ? ` in areaCode ${areaCode}` : ""}.`);
		}
		courseIds = resolved;
	}

	const rows: NormalizedTeeTime[] = [];
	for (const golfCourseId of courseIds) {
		const params: Record<string, string> = {
			applicationId: appId,
			accessKey,
			format: "json",
			playDate,
			hits: String(hits),
			page: String(page),
		};
		if (golfCourseId) params.golfCourseId = golfCourseId;
		if (!golfCourseId && areaCode) params.areaCode = areaCode;
		if (!golfCourseId && keyword) params.keyword = keyword;
		if (min !== undefined) params.minPrice = String(min);
		if (max !== undefined) params.maxPrice = String(max);

		const json = await callGora(planEndpoint, params);
		const courses = unwrapItems<GoraCourseItem>(json);
		for (const c of courses) {
			for (const entry of c.planInfo ?? []) {
				const plan = entry.plan;
				if (!plan) continue;
				const row = toNormalized(c, plan, playDate);
				if (row) rows.push(row);
			}
		}
	}

	if (cache) {
		cache.put(cacheKey, rows);
		cache.close();
	}
	emitNormalized(rows);
}

if (import.meta.main) await run(main);
