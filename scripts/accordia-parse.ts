#!/usr/bin/env bun
// Accordia Golf — reserve.accordiagolf.com. No public API.
//
// Two modes:
//   --mode course: LIVE static fetch (no browser needed) of a course-list or
//     course-detail page. These pages are server-rendered HTML, so a plain
//     GET + parse works. Yields plan metadata (weekday/weekend, lunch, cart
//     type, 2-some surcharge) and a representative "from" price where shown
//     on the page — NOT a date-specific bookable price, so priceIsFrom=true
//     and availability stays unknown.
//   --mode price: date-specific pricing likely comes from an internal
//     JSON/AJAX endpoint (an internal /api/coupon/couponInfoJson-style
//     endpoint is known to exist; other /api/... endpoints likely back
//     date search). Try --ajax-url first (direct fetch, cheap once
//     discovered via /browse), else --file for a captured response.
//
// robots.txt (reserve.accordiagolf.com) disallows ~30 specific course IDs
// (gid=NNN patterns) plus /global/ — otherwise open. This script fetches and
// parses robots.txt itself (best-effort; proceeds with an empty disallow set
// and a stderr warning if that fetch fails) and SKIPS any resolved gid that
// matches, with a clear stderr message, rather than fetching it.
//
// Field/selector names below are a best-effort guess — VALIDATE against a
// real page/capture before relying on this beyond triage.
//
// Usage:
//   bun scripts/accordia-parse.ts --mode course --play-date YYYY-MM-DD --prefecture "<pref>" [--course "<name>"]
//   bun scripts/accordia-parse.ts --mode price --play-date YYYY-MM-DD --course-url URL --ajax-url URL
//   bun scripts/accordia-parse.ts --mode price --play-date YYYY-MM-DD --file capture.json
//
// --play-date is required in both modes: in --mode course the page itself is
// not date-specific, but the caller's target date is still stamped onto each
// row (with priceIsFrom=true, availability=unknown) so it fits the Mode A
// (course+date) workflow.

import { type HTMLElement, parse } from "node-html-parser";
import { readFileSync } from "node:fs";
import { die, emitNormalized, parseArgs, run } from "./lib/args.ts";
import { isValidPlayDate, nowIso, parseYen } from "./lib/format.ts";
import { politeFetch } from "./lib/http.ts";
import { cartTypeFromText, findItemsArray, mealIncludedFromText, warnUnmatchedCapture } from "./lib/parse.ts";
import { type Maybe, type NormalizedTeeTime, UNKNOWN } from "./lib/types.ts";

const BASE = "https://reserve.accordiagolf.com";

async function getDisallowedGids(): Promise<Set<string>> {
	try {
		const res = await politeFetch(`${BASE}/robots.txt`);
		if (!res.ok) {
			process.stderr.write(
				`warning: robots.txt HTTP ${res.status}; proceeding without a disallow set — do not fetch /global/ or unknown gid pages blindly\n`,
			);
			return new Set();
		}
		const ids = new Set<string>();
		for (const m of res.body.matchAll(/gid=(\d+)/g)) ids.add(m[1]);
		return ids;
	} catch (err) {
		process.stderr.write(
			`warning: could not fetch robots.txt to check disallowed course IDs (${err instanceof Error ? err.message : err}); proceeding without that check\n`,
		);
		return new Set();
	}
}

function gidFromHref(href: string | undefined): string | undefined {
	return href?.match(/[?&]gid=(\d+)/)?.[1];
}

function isDisallowedHref(href: string | undefined, disallowed: Set<string>): boolean {
	if (!href) return false;
	if (href.includes("/global/")) return true;
	const gid = gidFromHref(href);
	return Boolean(gid && disallowed.has(gid));
}

function cartTypeOf(text: string | undefined): Maybe<"self" | "caddy"> {
	return cartTypeFromText(text);
}

function parseCourseCard(
	card: HTMLElement,
	prefecture: string | undefined,
	disallowed: Set<string>,
	playDate: string,
): NormalizedTeeTime | null {
	const a = card.querySelector("a[href*='/golfCourse/']") ?? card.querySelector("a");
	const href = a?.getAttribute("href");
	const gid = gidFromHref(href);
	if (isDisallowedHref(href, disallowed)) {
		process.stderr.write(`skipping ${href}: disallowed by robots.txt\n`);
		return null;
	}
	const courseName =
		card.querySelector(".courseName, .p-courseCard_name")?.text.trim() ?? a?.text.trim();
	const priceText = card.querySelector(".price, .p-courseCard_price")?.text ?? "";
	const priceJpy = parseYen(priceText);
	if (!courseName || priceJpy === null) return null;
	const cartText = card.querySelector(".cartType, .p-courseCard_cart")?.text;
	return {
		source: "accordia",
		course: { name: courseName, prefecture, sourceId: gid },
		title: courseName,
		url: href?.startsWith("http") ? href : `${BASE}${href ?? ""}`,
		// The page itself is not date-specific; playDate here is the date the
		// CALLER cares about (from the Mode A course+date workflow), not a
		// confirmed available date — hence priceIsFrom=true and availability=unknown.
		playDate,
		startTime: UNKNOWN,
		numPlayers: UNKNOWN,
		holes: UNKNOWN,
		cartType: cartTypeOf(cartText),
		mealIncluded: mealIncludedFromText(card.text),
		priceJpy,
		priceIsFrom: true,
		basePrice: UNKNOWN,
		courseUseTax: UNKNOWN,
		consumptionTax: UNKNOWN,
		otherTax: UNKNOWN,
		cartFeeJpy: UNKNOWN,
		taxIncluded: UNKNOWN,
		cancellationPolicy: UNKNOWN,
		availability: UNKNOWN, // list/detail pages are not date-confirmed.
		fetchedAt: nowIso(),
		raw: { courseName, priceText: priceText.trim().slice(0, 80), href, gid },
	};
}

interface PriceItem {
	courseUrl?: string;
	planName?: string;
	url?: string;
	startTime?: string;
	price?: number | string;
	cartType?: string;
	lunchIncluded?: boolean;
	minPlayers?: number;
	soldOut?: boolean;
}

function findItemsArrayPrice(json: unknown): PriceItem[] {
	return findItemsArray<PriceItem>(json);
}

function fromPriceItem(raw: PriceItem, playDate: string, courseName: string): NormalizedTeeTime | null {
	const priceJpy = typeof raw.price === "string" ? parseYen(raw.price) : raw.price;
	if (typeof priceJpy !== "number") return null;
	return {
		source: "accordia",
		course: { name: courseName },
		title: raw.planName ?? courseName,
		url: raw.url ?? raw.courseUrl ?? BASE,
		playDate,
		startTime: raw.startTime ?? UNKNOWN,
		numPlayers: typeof raw.minPlayers === "number" ? raw.minPlayers : UNKNOWN,
		holes: UNKNOWN,
		cartType: cartTypeOf(raw.cartType),
		mealIncluded: typeof raw.lunchIncluded === "boolean" ? raw.lunchIncluded : UNKNOWN,
		priceJpy,
		basePrice: UNKNOWN,
		courseUseTax: UNKNOWN,
		consumptionTax: UNKNOWN,
		otherTax: UNKNOWN,
		cartFeeJpy: UNKNOWN,
		taxIncluded: UNKNOWN,
		cancellationPolicy: UNKNOWN,
		availability: raw.soldOut === true ? false : UNKNOWN,
		fetchedAt: nowIso(),
		raw,
	};
}

async function runCourseMode(
	prefecture: string | undefined,
	course: string | undefined,
	playDate: string,
): Promise<NormalizedTeeTime[]> {
	const disallowed = await getDisallowedGids();
	const url = new URL(`${BASE}/golfCourseList/`);
	if (prefecture) url.searchParams.set("pref", prefecture);
	if (course) url.searchParams.set("keyword", course);
	const res = await politeFetch(url.toString());
	if (!res.ok) die(`Accordia fetch failed (HTTP ${res.status}) for ${url}`);
	const root = parse(res.body);
	const cards = root.querySelectorAll(".courseCard, .p-courseCard, [class*='courseList'] li");
	const rows: NormalizedTeeTime[] = [];
	for (const card of cards) {
		const row = parseCourseCard(card, prefecture, disallowed, playDate);
		if (row) rows.push(row);
	}
	warnUnmatchedCapture("accordia-parse", res.body, cards.length, rows.length);
	return rows;
}

async function runPriceMode(playDate: string, courseUrl: string | undefined, ajaxUrl: string | undefined, filePath: string | undefined): Promise<NormalizedTeeTime[]> {
	let body: string;
	if (ajaxUrl) {
		const res = await politeFetch(ajaxUrl, { headers: { Accept: "application/json" } });
		if (!res.ok) die(`Accordia AJAX fetch failed (HTTP ${res.status}). Re-capture with /browse and use --file.`);
		body = res.body;
	} else if (filePath) {
		body = readFileSync(filePath, "utf8");
	} else {
		die("--mode price requires --ajax-url or --file");
	}
	const json = JSON.parse(body) as unknown;
	const courseName = courseUrl?.match(/\/golfCourse\/[^/]+\/([^/]+)\//)?.[1] ?? "unknown course";
	return findItemsArrayPrice(json)
		.map((it) => fromPriceItem(it, playDate, courseName))
		.filter((r): r is NormalizedTeeTime => r !== null);
}

async function main(): Promise<void> {
	const args = parseArgs(process.argv.slice(2));
	const mode = args.flags.mode;
	const playDate = args.flags["play-date"];
	if (!isValidPlayDate(playDate)) {
		die("usage: accordia-parse.ts --mode course --play-date YYYY-MM-DD --prefecture NAME | --mode price --play-date YYYY-MM-DD (--ajax-url URL | --file PATH)");
	}
	if (mode === "course") {
		emitNormalized(await runCourseMode(args.flags.prefecture, args.flags.course, playDate));
	} else if (mode === "price") {
		emitNormalized(await runPriceMode(playDate, args.flags["course-url"], args.flags["ajax-url"], args.flags.file));
	} else {
		die("--mode must be 'course' or 'price'");
	}
}

if (import.meta.main) await run(main);
