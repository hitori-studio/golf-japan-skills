#!/usr/bin/env bun
// PGM (Pacific Golf Management) — booking.pacificgolf.co.jp. No public API.
// The search FORM is static HTML (course-name field `gc_name`, region + date
// + time-slot filters) but actual results/prices load via AJAX after
// submission, so this script never parses the form page itself.
//
// Two modes:
//   1. --ajax-url <url> [--method GET|POST] [--body '...']: call a
//      previously-discovered results endpoint directly (cheap, no browser).
//      Discover it once via `/browse`: submit the search form, inspect the
//      network panel for the results XHR, note its URL/method/body, then
//      reuse --ajax-url for subsequent queries instead of re-capturing.
//   2. --file <path>: parse a captured JSON/HTML response body directly.
//
// Field names in fromJsonItem()/fromHtml() below are a best-effort guess —
// VALIDATE against a real capture before relying on this beyond triage.
//
// robots.txt on booking.pacificgolf.co.jp is fully open — no disallowed
// paths — but keep volume low regardless (no API means no rate-limit
// contract to rely on).
//
// Usage:
//   bun scripts/pgm-parse.ts --play-date YYYY-MM-DD --ajax-url URL [--method GET|POST] [--body '...']
//   bun scripts/pgm-parse.ts --play-date YYYY-MM-DD --file capture.json
//   bun scripts/pgm-parse.ts --play-date YYYY-MM-DD --file capture.html

import { type HTMLElement, parse } from "node-html-parser";
import { readFileSync } from "node:fs";
import { die, emitNormalized, parseArgs, run } from "./lib/args.ts";
import { isValidPlayDate, nowIso, parseYen } from "./lib/format.ts";
import { politeFetch } from "./lib/http.ts";
import { cartTypeFromText, findItemsArray, warnUnmatchedCapture } from "./lib/parse.ts";
import { type Maybe, type NormalizedTeeTime, UNKNOWN } from "./lib/types.ts";

interface PgmItem {
	gcName?: string;
	planName?: string;
	url?: string;
	startTime?: string;
	price?: number | string;
	cartType?: string;
	lunchIncluded?: boolean;
	minPlayers?: number;
	soldOut?: boolean;
}

function cartTypeOf(text: string | undefined): Maybe<"self" | "caddy"> {
	return cartTypeFromText(text);
}

function fromJsonItem(raw: PgmItem, playDate: string): NormalizedTeeTime | null {
	const priceJpy = typeof raw.price === "string" ? parseYen(raw.price) : raw.price;
	if (!raw.gcName || typeof priceJpy !== "number") return null;
	return {
		source: "pgm",
		course: { name: raw.gcName },
		title: raw.planName ?? raw.gcName,
		url: raw.url ?? "https://booking.pacificgolf.co.jp/",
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

function findItemsArrayPgm(json: unknown): PgmItem[] {
	return findItemsArray<PgmItem>(json);
}

function fromHtml(html: string, playDate: string): NormalizedTeeTime[] {
	const root = parse(html);
	const cards = root.querySelectorAll(".resultItem, .gc-item, [class*='result']");
	const out: NormalizedTeeTime[] = [];
	for (const card of cards) {
		const row = parseHtmlCard(card, playDate);
		if (row) out.push(row);
	}
	warnUnmatchedCapture("pgm-parse", html, cards.length, out.length);
	return out;
}

function parseHtmlCard(card: HTMLElement, playDate: string): NormalizedTeeTime | null {
	const a = card.querySelector("a");
	const href = a?.getAttribute("href");
	const gcName = card.querySelector(".gcName, .courseName")?.text.trim() ?? a?.text.trim();
	const priceEl = card.querySelector(".price");
	const priceText = priceEl?.text ?? "";
	const priceJpy = parseYen(priceText);
	if (!gcName || priceJpy === null) return null;
	return {
		source: "pgm",
		course: { name: gcName },
		title: gcName,
		url: href?.startsWith("http") ? href : `https://booking.pacificgolf.co.jp${href ?? ""}`,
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
		raw: { gcName, priceText: priceText.trim().slice(0, 80), href },
	};
}

function parseBody(body: string, playDate: string): NormalizedTeeTime[] {
	const trimmed = body.trimStart();
	if (trimmed.startsWith("{") || trimmed.startsWith("[")) {
		const json = JSON.parse(body) as unknown;
		return findItemsArrayPgm(json)
			.map((it) => fromJsonItem(it, playDate))
			.filter((r): r is NormalizedTeeTime => r !== null);
	}
	return fromHtml(body, playDate);
}

async function main(): Promise<void> {
	const args = parseArgs(process.argv.slice(2));
	const playDate = args.flags["play-date"];
	if (!isValidPlayDate(playDate)) {
		die(
			"usage: pgm-parse.ts --play-date YYYY-MM-DD (--ajax-url URL [--method GET|POST] [--body '...'] | --file <path>)",
		);
	}

	let body: string;
	if (args.flags["ajax-url"]) {
		const method = (args.flags.method ?? "GET").toUpperCase();
		const res = await politeFetch(args.flags["ajax-url"], {
			method,
			body: args.flags.body,
			headers: {
				Accept: "application/json, text/html",
				...(method === "POST" ? { "Content-Type": "application/json" } : {}),
			},
		});
		if (!res.ok) die(`PGM AJAX fetch failed (HTTP ${res.status}). Re-capture with /browse and use --file.`);
		body = res.body;
	} else if (args.flags.file) {
		body = readFileSync(args.flags.file, "utf8");
	} else {
		die("provide --ajax-url or --file — see script header for how to discover the AJAX endpoint via /browse");
	}

	emitNormalized(parseBody(body, playDate));
}

if (import.meta.main) await run(main);
