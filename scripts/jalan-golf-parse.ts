#!/usr/bin/env bun
// じゃらんゴルフ (golf-jalan.net) — course-detail-page, date-specific plan-list
// parser. Calibrated against a real capture (2026-08-17) of
//   https://golf-jalan.net/<gc-code>/?playScheule=YYYY/MM/DD&playMonth=<M-1>&playDate=DD#h2_calendar
// (gc-code e.g. "gc00960"; playMonth is 0-indexed, so September = 8).
//
// Jalan Golf has no public API, and unlike a generic "search results" page,
// pricing lives on each COURSE's own detail page for a specific date — find
// the gc-code first (via the course-ranking page, e.g.
// https://golf-jalan.net/course/kanto/chiba/, or a course-name search), then
// load that course's page for your target date.
//
// IMPORTANT — navigating straight to the URL with playScheule/playMonth/
// playDate query params is NOT reliably enough on its own: in testing, the
// plan table sometimes still showed a different/default date's rows until
// the matching day cell in the on-page calendar was actually clicked. Always
// verify before capturing: the page must contain a
// `<div class="triangle-arrow-wrap"><span>MM月DD日</span>のプラン</div>`
// block whose MM/DD matches your target date (this script checks that itself
// and dies with a clear message if it doesn't match, or if the block is
// entirely missing).
//
// Real structure (calibrated against a live capture, not a guess):
//   Course header: div.golfCourseHeader[data-golfcd]
//     h1.jsGoflPanelName                  — course name
//     ul.access li.ellipsis-address span  — "【住所】<address, starts with prefecture>"
//   Date confirmation: div.triangle-arrow-wrap span  — "MM月DD日" (see above)
//   Plan table: table.planList-oneDay.jscPlanList tbody tr[data-detail-id]
//     td.planName a.planName        — plan title text + href (contains ymd=YYYYMMDD, clubId, detailId)
//     td.planicon .iconList li svg title  — feature keywords (order not guaranteed):
//       "昼食付き"/"昼食なし"            → meal included/not
//       "セルフ"/"キャディ"付            → cart type self/caddy
//       "N・M人" (or any "N人")          → a player-count hint; first number used as numPlayers
//       "Nホール"                        → holes (9 or 18)
//     td.fee .price                 — pre-total price (→ basePrice)
//     td.fee .totalPrice            — "(総額N円)" — the actual amount charged (→ priceJpy)
//   No 税込/税抜 label anywhere on this page — taxIncluded stays unknown.
//   Rows in this table are exactly the plans bookable on the target date, so
//   availability is set true for every parsed row (no "sold out" rows are
//   ever listed here — a fully booked course simply shows no/fewer rows).
//
// Usage:
//   bun scripts/jalan-golf-parse.ts --play-date YYYY-MM-DD --course-url <page-url> (--file capture.html | stdin)
//
// --course-url is the page URL you captured from (used to resolve relative
// hrefs and as a URL fallback); omit it and the script falls back to
// resolving hrefs against https://golf-jalan.net/.
//
// A JSON input path is also accepted as a secondary, UNVERIFIED fallback (in
// case a future capture finds a real XHR endpoint) — see
// findItemsArray()/fromJsonItem() below.

import { type HTMLElement, parse } from "node-html-parser";
import { readFileSync } from "node:fs";
import { die, emitNormalized, parseArgs, readStdin, run } from "./lib/args.ts";
import { isValidPlayDate, nowIso, parseYen } from "./lib/format.ts";
import { cartTypeFromText, findItemsArray, mealIncludedFromText } from "./lib/parse.ts";
import { type Maybe, type NormalizedTeeTime, UNKNOWN } from "./lib/types.ts";

const DEFAULT_BASE = "https://golf-jalan.net/";

const PREFECTURE_RE = /(北海道|東京都|京都府|大阪府|.{2,3}?県)/;

export function extractPrefecture(addressText: string | undefined): string | undefined {
	if (!addressText) return undefined;
	// Strip whitespace and any 【label】 prefix (e.g. "【住所】") first —
	// otherwise the lazy quantifier in PREFECTURE_RE can match starting one
	// position too early (a tab or a "】" right before "千葉県" also satisfies
	// ".{2,3}?県" and is the leftmost match).
	const cleaned = addressText.replace(/\s+/g, "").replace(/【[^】]*】/g, "");
	return cleaned.match(PREFECTURE_RE)?.[1];
}

function cartTypeOf(titles: string[]): Maybe<"self" | "caddy"> {
	return cartTypeFromText(titles.join(" "));
}

function mealOf(titles: string[]): Maybe<boolean> {
	return mealIncludedFromText(titles.join(" "));
}

function holesOf(titles: string[]): Maybe<9 | 18> {
	for (const t of titles) {
		const m = t.match(/(\d+)\s*ホール/);
		if (m) {
			const n = Number(m[1]);
			if (n === 9 || n === 18) return n;
		}
	}
	return UNKNOWN;
}

function numPlayersOf(titles: string[]): Maybe<number> {
	for (const t of titles) {
		const m = t.match(/(\d+)\s*[・･]?\s*\d*\s*人/);
		if (m) {
			const n = Number(m[1]);
			if (Number.isFinite(n) && n > 0) return n;
		}
	}
	return UNKNOWN;
}

function parseRow(
	tr: HTMLElement,
	playDate: string,
	courseName: string,
	prefecture: string | undefined,
	baseUrl: string,
): NormalizedTeeTime | null {
	const nameA = tr.querySelector("td.planName a.planName");
	const title = nameA?.text.trim().replace(/\s+/g, " ");
	const href = nameA?.getAttribute("href");
	if (!title) return null;

	const iconTitles = tr.querySelectorAll("td.planicon .iconList li svg title").map((t) => t.text.trim());

	const priceText = tr.querySelector("td.fee .price")?.text ?? "";
	const totalText = tr.querySelector("td.fee .totalPrice")?.text ?? "";
	const basePrice = parseYen(priceText);
	const priceJpy = parseYen(totalText) ?? basePrice;
	if (priceJpy === null) return null;

	return {
		source: "jalan",
		course: { name: courseName, prefecture },
		title,
		url: href ? new URL(href, baseUrl).href : baseUrl,
		playDate,
		startTime: UNKNOWN,
		numPlayers: numPlayersOf(iconTitles),
		holes: holesOf(iconTitles),
		cartType: cartTypeOf(iconTitles),
		mealIncluded: mealOf(iconTitles),
		priceJpy,
		basePrice: basePrice ?? UNKNOWN,
		courseUseTax: UNKNOWN,
		consumptionTax: UNKNOWN,
		otherTax: UNKNOWN,
		cartFeeJpy: UNKNOWN,
		taxIncluded: UNKNOWN, // no 税込/税抜 label present on this page
		cancellationPolicy: UNKNOWN,
		availability: true, // only bookable plans for the date are ever listed here
		fetchedAt: nowIso(),
		raw: { title, priceText: priceText.trim(), totalText: totalText.trim(), iconTitles, href },
	};
}

export function parseCourseDetailPage(html: string, playDate: string, courseUrl: string | undefined): NormalizedTeeTime[] {
	const root = parse(html);
	const baseUrl = courseUrl ?? DEFAULT_BASE;

	const dateLabel = root.querySelector(".triangle-arrow-wrap span")?.text.trim();
	if (!dateLabel) {
		throw new Error(
			"could not find the date-confirmation heading (div.triangle-arrow-wrap span) in this capture — " +
				"the page may not have finished loading the plan list for a specific date. Click the target " +
				"date's calendar cell before capturing (see script header).",
		);
	}
	const [, wantMonth, wantDay] = playDate.match(/^\d{4}-(\d{2})-(\d{2})$/) ?? [];
	const gotMatch = dateLabel.match(/(\d{1,2})月(\d{1,2})日/);
	if (!gotMatch || Number(gotMatch[1]) !== Number(wantMonth) || Number(gotMatch[2]) !== Number(wantDay)) {
		throw new Error(
			`capture shows plans for "${dateLabel}" but --play-date was ${playDate} — re-capture after clicking ` +
				"the correct calendar day cell (see script header for why this matters).",
		);
	}

	const courseName = root.querySelector("h1.jsGoflPanelName")?.text.trim();
	const addressText = root.querySelector("ul.access li.ellipsis-address span")?.text;
	const prefecture = extractPrefecture(addressText);
	if (!courseName) throw new Error("could not find the course name (h1.jsGoflPanelName) in this capture");

	const rows = root.querySelectorAll("table.planList-oneDay.jscPlanList tbody tr[data-detail-id]");
	return rows
		.map((tr) => parseRow(tr, playDate, courseName, prefecture, baseUrl))
		.filter((r): r is NormalizedTeeTime => r !== null);
}

// --- Secondary, unverified JSON fallback (kept in case a real XHR endpoint
// is found in a future capture) ---

interface JalanItem {
	golfCourseName?: string;
	courseName?: string;
	prefecture?: string;
	planName?: string;
	title?: string;
	url?: string;
	planUrl?: string;
	startTime?: string;
	price?: number | string;
	lunchIncluded?: boolean;
	cartType?: string;
	minPlayers?: number;
	soldOut?: boolean;
}

function fromJsonItem(raw: JalanItem, playDate: string, prefecture: string | undefined): NormalizedTeeTime | null {
	const courseName = raw.golfCourseName ?? raw.courseName;
	const priceJpy = typeof raw.price === "string" ? parseYen(raw.price) : raw.price;
	if (!courseName || typeof priceJpy !== "number") return null;
	return {
		source: "jalan",
		course: { name: courseName, prefecture: raw.prefecture ?? prefecture },
		title: raw.planName ?? raw.title ?? courseName,
		url: raw.planUrl ?? raw.url ?? DEFAULT_BASE,
		playDate,
		startTime: raw.startTime ?? UNKNOWN,
		numPlayers: typeof raw.minPlayers === "number" ? raw.minPlayers : UNKNOWN,
		holes: UNKNOWN,
		cartType: cartTypeFromText(raw.cartType),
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

async function main(): Promise<void> {
	const args = parseArgs(process.argv.slice(2));
	const playDate = args.flags["play-date"];
	if (!isValidPlayDate(playDate)) {
		die("usage: jalan-golf-parse.ts --play-date YYYY-MM-DD [--course-url URL] (--file <path> | stdin)");
	}

	const input = args.flags.file ? readFileSync(args.flags.file, "utf8") : await readStdin();
	if (!input.trim()) die("no input: pipe HTML captured via the /browse skill, or pass --file <path>");

	const trimmed = input.trimStart();
	if (trimmed.startsWith("{") || trimmed.startsWith("[")) {
		process.stderr.write(
			"warning: Jalan JSON input is an unverified fallback; rows are not from the calibrated HTML parser.\n",
		);
		const json = JSON.parse(input) as unknown;
		const rows = findItemsArray<JalanItem>(json)
			.map((it) => fromJsonItem(it, playDate, args.flags.prefecture))
			.filter((r): r is NormalizedTeeTime => r !== null);
		emitNormalized(rows);
		return;
	}

	emitNormalized(parseCourseDetailPage(input, playDate, args.flags["course-url"]));
}

if (import.meta.main) await run(main);
