#!/usr/bin/env bun
// GDO (ゴルフダイジェスト・オンライン / reserve.golfdigest.co.jp) parser.
// No public API. A direct fetch of the reservation site returns HTTP 403 —
// GDO shows active anti-bot defenses — so this script NEVER live-fetches.
// It is browser-only and BEST-EFFORT: use the /browse skill for a real
// interactive session, capture the search results JSON/HTML, and feed it
// here. Keep volume very low; if you land on a block/CAPTCHA page, stop —
// do not retry aggressively.
//
// Non-fatal by design: on unparseable/empty input this emits [] (an empty
// JSON array) rather than throwing. GDO is a best-effort 5th source — the
// overall golf-jp workflow must be able to proceed without it if a capture
// fails or the page is blocked. Do NOT change this to die() on bad input.
//
// Field names below are a best-effort guess — VALIDATE against a real
// capture before relying on this beyond triage. GDO is known for "HOT
// PRICE" same-day/day-before discount deals; look for a discount/deal flag
// if present in a real capture.
//
// Usage:
//   <capture> | bun scripts/gdo-parse.ts --play-date YYYY-MM-DD
//   bun scripts/gdo-parse.ts --file capture.json --play-date YYYY-MM-DD
//   bun scripts/gdo-parse.ts --file capture.html --play-date YYYY-MM-DD

import { type HTMLElement, parse } from "node-html-parser";
import { readFileSync } from "node:fs";
import { emit, emitNormalized, parseArgs, readStdin, run } from "./lib/args.ts";
import { isValidPlayDate, nowIso, parseYen } from "./lib/format.ts";
import { findItemsArray, warnUnmatchedCapture } from "./lib/parse.ts";
import { type NormalizedTeeTime, UNKNOWN } from "./lib/types.ts";

interface GdoItem {
	courseName?: string;
	planName?: string;
	url?: string;
	startTime?: string;
	price?: number | string;
	hotPrice?: boolean;
	soldOut?: boolean;
}

function fromJsonItem(raw: GdoItem, playDate: string): NormalizedTeeTime | null {
	const priceJpy = typeof raw.price === "string" ? parseYen(raw.price) : raw.price;
	if (!raw.courseName || typeof priceJpy !== "number") return null;
	return {
		source: "gdo",
		course: { name: raw.courseName },
		title: raw.planName ?? raw.courseName,
		url: raw.url ?? "https://reserve.golfdigest.co.jp/",
		playDate,
		startTime: raw.startTime ?? UNKNOWN,
		numPlayers: UNKNOWN,
		holes: UNKNOWN,
		cartType: UNKNOWN,
		mealIncluded: UNKNOWN,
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

function findItemsArrayGdo(json: unknown): GdoItem[] {
	return findItemsArray<GdoItem>(json);
}

function fromHtml(html: string, playDate: string): NormalizedTeeTime[] {
	const root = parse(html);
	const cards = root.querySelectorAll(".planCard, .resultItem, [class*='hotprice' i]");
	const out: NormalizedTeeTime[] = [];
	for (const card of cards) {
		const row = parseHtmlCard(card, playDate);
		if (row) out.push(row);
	}
	warnUnmatchedCapture("gdo-parse", html, cards.length, out.length);
	return out;
}

function parseHtmlCard(card: HTMLElement, playDate: string): NormalizedTeeTime | null {
	const a = card.querySelector("a");
	const href = a?.getAttribute("href");
	const courseName = card.querySelector(".courseName")?.text.trim() ?? a?.text.trim();
	const priceEl = card.querySelector(".price");
	const priceText = priceEl?.text ?? "";
	const priceJpy = parseYen(priceText);
	if (!courseName || priceJpy === null) return null;
	return {
		source: "gdo",
		course: { name: courseName },
		title: courseName,
		url: href?.startsWith("http") ? href : `https://reserve.golfdigest.co.jp${href ?? ""}`,
		playDate,
		startTime: UNKNOWN,
		numPlayers: UNKNOWN,
		holes: UNKNOWN,
		cartType: UNKNOWN,
		mealIncluded: UNKNOWN,
		priceJpy,
		basePrice: UNKNOWN,
		courseUseTax: UNKNOWN,
		consumptionTax: UNKNOWN,
		otherTax: UNKNOWN,
		cartFeeJpy: UNKNOWN,
		taxIncluded: UNKNOWN,
		cancellationPolicy: UNKNOWN,
		availability: card.text.includes("満室") ? false : UNKNOWN,
		fetchedAt: nowIso(),
		raw: { courseName, priceText: priceText.trim().slice(0, 80), href },
	};
}

async function main(): Promise<void> {
	const args = parseArgs(process.argv.slice(2));
	const playDate = args.flags["play-date"];

	// Best-effort: any failure to get a usable, date-valid input emits []
	// rather than throwing — GDO must never be a hard blocker for the workflow.
	if (!isValidPlayDate(playDate)) {
		process.stderr.write("gdo-parse: missing/invalid --play-date, emitting [] (non-fatal)\n");
		emit([]);
		return;
	}

	const input = args.flags.file ? readFileSync(args.flags.file, "utf8") : await readStdin();
	if (!input.trim()) {
		process.stderr.write("gdo-parse: no input (capture may have been blocked), emitting [] (non-fatal)\n");
		emit([]);
		return;
	}

	try {
		const trimmed = input.trimStart();
		let rows: NormalizedTeeTime[];
		if (trimmed.startsWith("{") || trimmed.startsWith("[")) {
			const json = JSON.parse(input) as unknown;
			rows = findItemsArrayGdo(json)
				.map((it) => fromJsonItem(it, playDate))
				.filter((r): r is NormalizedTeeTime => r !== null);
		} else {
			rows = fromHtml(input, playDate);
		}
		emitNormalized(rows);
	} catch (err) {
		process.stderr.write(
			`gdo-parse: failed to parse input (${err instanceof Error ? err.message : err}), emitting [] (non-fatal)\n`,
		);
		emit([]);
	}
}

if (import.meta.main) await run(main);
