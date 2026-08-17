#!/usr/bin/env bun
// Aggregate normalized tee-time rows from multiple providers into a
// cross-source view.
//
// Reads NormalizedTeeTime[] JSON from each file argument and/or stdin, then:
//   - splits rows into COMPARABLE (golfTotal() resolves — tax-included price
//     + known cart fee, and not a from/minimum price) and PROVISIONAL
//     (everything else — unknown tax/cart fee, or a from-price);
//   - ranks comparable rows by golf total, provisional rows by listing price
//     only (clearly labeled — an unknown-cart-fee row never outranks a known
//     total);
//   - excludes explicitly sold-out rows (availability === false) from both
//     rankings, listing them separately;
//   - groups POSSIBLE same course across sources by normalized course name +
//     prefecture. Unlike kakaku-jp's JAN/exact-model identity, golf courses
//     have no universal ID — this is a heuristic, lossy match over
//     natural-language names, so it is never treated as confirmed identity:
//     rows are shown side by side for human verification, never merged or
//     summed.
//
// Usage:
//   bun scripts/compare.ts gora.json jalan.json [--top N] [--players N] [--json]
//   bun scripts/compare.ts < merged.json          # stdin = ONE JSON array of rows
// Multiple sources: pass each file as an argument (each is parsed separately).
// stdin accepts a single JSON array only (not concatenated arrays / NDJSON).
// --top N limits each of comparable and provisional (not a combined list).
// --players N drops rows whose known minimum party size exceeds N.

import { readFileSync } from "node:fs";
import { die, emit, intFlag, parseArgs, readStdin, run } from "./lib/args.ts";
import { golfTotal, normalizeCourseName, yen } from "./lib/format.ts";
import { normalizePrefecture } from "./lib/prefecture.ts";
import { assertNormalizedTeeTime, isKnown, type Maybe, type NormalizedTeeTime } from "./lib/types.ts";

type RankingBasis = "golf_total" | "listing_price";

interface AnnotatedRow {
	teeTime: NormalizedTeeTime;
	/** Golf total (price + cart fee) when comparable, else unknown. */
	total: Maybe<number>;
	comparable: boolean;
	rankingBasis: RankingBasis;
	identityKey: string | null;
}

interface MatchGroup {
	key: string;
	sources: string[];
	rows: AnnotatedRow[];
}

interface ComparisonReport {
	comparable: AnnotatedRow[];
	provisional: AnnotatedRow[];
	unavailable: AnnotatedRow[];
	possibleSameCourse: MatchGroup[];
	counts: { total: number; comparable: number; provisional: number; unavailable: number };
}

function annotate(t: NormalizedTeeTime): AnnotatedRow {
	const total = golfTotal(t.priceJpy, t.cartFeeJpy, t.taxIncluded);
	const comparable = isKnown(total) && t.priceIsFrom !== true;
	const name = normalizeCourseName(t.course.name);
	const pref = normalizePrefecture(t.course.prefecture) ?? "unknown";
	const identityKey = name ? `course:${pref}:${name}` : null;
	return {
		teeTime: t,
		total,
		comparable,
		rankingBasis: comparable ? "golf_total" : "listing_price",
		identityKey,
	};
}

export function applyPlayerFilter(rows: NormalizedTeeTime[], players: number | undefined): NormalizedTeeTime[] {
	if (players === undefined) return rows;
	return rows.filter((t) => !isKnown(t.numPlayers) || t.numPlayers <= players);
}

export function build(rows: NormalizedTeeTime[], top: number | undefined): ComparisonReport {
	const annotated = rows.map(annotate);

	// Explicitly sold-out rows are never ranked as bookable prices; unknown
	// availability stays in (we don't know it's unavailable).
	const unavailable = annotated.filter((r) => r.teeTime.availability === false);
	const open = annotated.filter((r) => r.teeTime.availability !== false);

	const comparable = open
		.filter((r) => r.comparable)
		.sort((a, b) => (a.total as number) - (b.total as number));
	const provisional = open
		.filter((r) => !r.comparable)
		.sort((a, b) => a.teeTime.priceJpy - b.teeTime.priceJpy);

	// Group possible same course across sources by identity key; keep only
	// multi-source groups of still-open rows — sold-out listings stay in the
	// unavailable section, not here. Heuristic name match, not identity.
	const byKey = new Map<string, AnnotatedRow[]>();
	for (const r of open) {
		if (!r.identityKey) continue;
		const list = byKey.get(r.identityKey) ?? [];
		list.push(r);
		byKey.set(r.identityKey, list);
	}
	const possibleSameCourse: MatchGroup[] = [];
	for (const [key, list] of byKey) {
		const sources = [...new Set(list.map((r) => r.teeTime.source))];
		if (sources.length > 1) {
			possibleSameCourse.push({
				key,
				sources,
				rows: list.sort((a, b) => a.teeTime.priceJpy - b.teeTime.priceJpy),
			});
		}
	}

	return {
		comparable: top ? comparable.slice(0, top) : comparable,
		provisional: top ? provisional.slice(0, top) : provisional,
		unavailable,
		possibleSameCourse,
		counts: {
			total: rows.length,
			comparable: comparable.length,
			provisional: provisional.length,
			unavailable: unavailable.length,
		},
	};
}

function trunc(s: string, n: number): string {
	return s.length > n ? `${s.slice(0, n - 1)}…` : s;
}

function avail(v: Maybe<boolean>): string {
	return isKnown(v) ? (v ? "✓" : "✗") : "?";
}

function renderMarkdown(report: ComparisonReport): string {
	const out: string[] = [];
	const c = report.counts;
	out.push(
		`# Tee-time comparison — ${c.total} listings (${c.comparable} comparable, ${c.provisional} provisional, ${c.unavailable} sold out)\n`,
	);

	out.push("## Comparable totals");
	out.push(
		"_Ranked by price + cart fee. Only tax-included prices with a known cart fee, excluding from/minimum prices. This is the only true ranking — recommend from here._\n",
	);
	if (report.comparable.length === 0) {
		out.push("_None — no listing had both a tax-included price and a known cart fee._\n");
	} else {
		out.push("| # | Total | Price | Cart fee | Source | Course | Plan | Date | Time | Stock | URL |");
		out.push("|--:|------:|------:|---------:|--------|--------|------|------|:----:|:-----:|-----|");
		report.comparable.forEach((r, i) => {
			const t = r.teeTime;
			out.push(
				`| ${i + 1} | ${yen(r.total)} | ${yen(t.priceJpy)} | ${yen(t.cartFeeJpy)} | ${t.source} | ${trunc(t.course.name, 30)} | ${trunc(t.title, 30)} | ${t.playDate} | ${isKnown(t.startTime) ? t.startTime : "?"} | ${avail(t.availability)} | ${t.url} |`,
			);
		});
		out.push("");
	}

	out.push("## Provisional (listing price only — not a golf total)");
	out.push(
		"_Cart fee/tax unknown or a from/minimum price. Sorted by listing price; NOT directly comparable to the totals above._\n",
	);
	if (report.provisional.length === 0) {
		out.push("_None._\n");
	} else {
		out.push("| # | Price | From? | Cart fee | Tax-incl | Source | Course | Plan | Date | URL |");
		out.push("|--:|------:|:-----:|---------:|:--------:|--------|--------|------|------|-----|");
		report.provisional.forEach((r, i) => {
			const t = r.teeTime;
			const from = t.priceIsFrom ? "from" : "";
			const tax = isKnown(t.taxIncluded) ? (t.taxIncluded ? "yes" : "no") : "?";
			out.push(
				`| ${i + 1} | ${yen(t.priceJpy)} | ${from} | ${yen(t.cartFeeJpy)} | ${tax} | ${t.source} | ${trunc(t.course.name, 30)} | ${trunc(t.title, 30)} | ${t.playDate} | ${t.url} |`,
			);
		});
		out.push("");
	}

	if (report.unavailable.length > 0) {
		out.push("## Sold out / no availability (excluded from rankings)");
		out.push("| Price | Source | Course | Date | URL |");
		out.push("|------:|--------|--------|------|-----|");
		for (const r of report.unavailable) {
			const t = r.teeTime;
			out.push(`| ${yen(t.priceJpy)} | ${t.source} | ${trunc(t.course.name, 30)} | ${t.playDate} | ${t.url} |`);
		}
		out.push("");
	}

	if (report.possibleSameCourse.length > 0) {
		out.push("## Possible same course across sources (name match — verify before treating as the same course)");
		for (const g of report.possibleSameCourse) {
			out.push(`\n**${g.key}** — ${g.sources.join(", ")}`);
			out.push("| Price | From? | Source | Course | Plan | Date | URL |");
			out.push("|------:|:-----:|--------|--------|------|------|-----|");
			for (const r of g.rows) {
				const t = r.teeTime;
				out.push(
					`| ${yen(t.priceJpy)} | ${t.priceIsFrom ? "from" : ""} | ${t.source} | ${trunc(t.course.name, 30)} | ${trunc(t.title, 30)} | ${t.playDate} | ${t.url} |`,
				);
			}
		}
		out.push("");
	}
	return out.join("\n");
}

async function main(): Promise<void> {
	const args = parseArgs(process.argv.slice(2));
	const blobs: string[] = [];
	for (const f of args.positionals) blobs.push(readFileSync(f, "utf8"));
	const piped = await readStdin();
	if (piped.trim()) blobs.push(piped);
	if (blobs.length === 0) die("usage: compare.ts <file.json>... [--top N] [--players N] [--json]   (or pipe JSON via stdin)");

	const rows: NormalizedTeeTime[] = [];
	for (const blob of blobs) {
		const parsed = JSON.parse(blob) as unknown;
		const arr = Array.isArray(parsed) ? parsed : [parsed];
		arr.forEach((v, i) => {
			assertNormalizedTeeTime(v, `input row ${i}`);
			rows.push(v);
		});
	}

	const report = build(applyPlayerFilter(rows, intFlag(args, "players")), intFlag(args, "top"));
	if (args.bools.has("json")) {
		emit(report);
	} else {
		process.stdout.write(`${renderMarkdown(report)}\n`);
	}
}

if (import.meta.main) await run(main);
