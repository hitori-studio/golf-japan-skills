---
name: golf-jp
description: Research and compare green-fee / tee-time prices for golf courses in Japan across booking sources — Rakuten GORA (楽天GORA), じゃらんゴルフ, GDO (ゴルフダイジェスト・オンライン), PGM (パシフィックゴルフマネジメント), and Accordia Golf (アコーディアゴルフ). Uses the official GORA API where available and page/AJAX capture elsewhere, then merges everything into one normalized comparison. Price research only — never books a tee time or handles payment. Use when the user wants to find a tee time, compare green fees, check golf course prices in Japan, or asks "cheapest tee time near X" / "how much to play at <course>".
---

# golf-jp — Japanese golf course price research

Search several Japanese golf booking sources for tee-times, normalize every
listing into one shape, and produce a single ranked comparison. Prefers the
official Rakuten GORA API and falls back to page/AJAX capture (via the
`/browse` skill) for the four sources with no public API.

> **Price research only.** This skill never submits a reservation, enters
> payment details, or completes a booking on any site. `url` values in every
> result are for a human to open and finish themselves. No script in this
> skill may POST/submit a booking form — only GET/search endpoints and
> read-only browser capture are in scope.

## Source matrix

| Source | Access | Auth | Notes |
|--------|--------|------|-------|
| Rakuten GORA (楽天GORA) | Official API (`GoraGolfCourseSearch`/`GoraGolfCourseDetail`/`GoraPlanSearch`) — **calibrated, verified working live** | `applicationId` + `accessKey` | Tax-in total price; `cartFeeJpy` is 0 only when that plan's price identity holds. Try reusing kakaku-jp's Rakuten credentials first; if you hit `403 CLIENT_IP_NOT_ALLOWED`, check the app's IP allowlist. |
| じゃらんゴルフ (golf-jalan.net) | No API — browser-capture of the **course detail** page | none | **Calibrated.** robots.txt allows search/listing; never `/browse` into `/reserve/` (disallowed) — plan `url`s are for the human to open. |
| GDO / PGM / Accordia | No API — capture parsers, **uncalibrated** | none | Triage only until a real capture has been validated. Do **not** recommend their prices as cheapest. GDO is non-fatal (`[]` if blocked). Accordia `--mode course` is a from-price catalog, not a tee time. |

## Setup

See `docs/setup.md`. Only Rakuten GORA needs credentials, in
`~/.local/secrets/golf-jp.env` (falls back to kakaku-jp's Rakuten
credentials if present — often no extra setup needed). The other four
sources need none. `bun install` once in this skill directory.

## The normalized contract

Every provider emits an array of the shape in `scripts/lib/types.ts`
(`NormalizedTeeTime`). Key rules that make the comparison trustworthy:

- **Unknown stays unknown.** A missing cart fee is never `0` (never "no
  extra fee"); a missing cancellation policy is never "free"; missing
  `numPlayers`/`holes` are never defaulted; unknown `taxIncluded` is never
  assumed tax-in.
- **`priceJpy`** is the listing price and is always present.
- **`priceIsFrom: true`** marks a from/minimum price (e.g. Accordia's static
  plan listing before a specific date is searched) — not one bookable
  slot's exact price.
- **Course identity is a heuristic, not a guarantee.** Golf courses have no
  barcode-equivalent universal ID like kakaku-jp's JAN/model matching.
  Cross-source grouping uses a normalized course name + **canonical
  prefecture** (千葉県 / 千葉 / Chiba all become 千葉) — always verify
  before treating two rows as literally the same course.

**Read `docs/providers.md` before any `/browse` capture** (Jalan date-click,
robots paths, GDO/PGM/Accordia caveats). `docs/setup.md` covers credentials.

## Workflow

Supports two search modes. Always collect **course or prefecture, play date,
and party size**. Pass party size to compare as `--players N` (drops rows
whose known minimum party size exceeds N; unknown `numPlayers` stay in).

GORA `--area-code` is the JIS prefecture code 1–47 (1 北海道, 11 埼玉,
12 千葉, 13 東京, 14 神奈川, 20 長野, 26 京都, 27 大阪, 47 沖縄, …). Prefer
`--prefecture 長野` (or `東京都` / `Chiba`) and let the script map it.

### Mode A — specific course + date

Clarify the course name, prefecture (if known), play date, and party size.
Always run GORA + Jalan. Also run PGM/Accordia if you think the course is
on those networks — empty output is fine, a stderr "0 usable rows" warning
means the parser didn't match the markup, **not** "no availability". Skip
GDO if blocked. **Do not recommend Accordia `--mode course` rows as a tee
time** (`priceIsFrom: true`, availability unknown — catalog from-price only).

```bash
cd ~/.claude/skills/golf-jp
bun scripts/rakuten-gora-search.ts --play-date 2026-09-15 --course "<course name>" --prefecture "<pref>" --cache > /tmp/gora.json
bun scripts/accordia-parse.ts --mode course --play-date 2026-09-15 --prefecture "<pref>" --course "<name>" > /tmp/accordia.json
# Jalan: find gc-code via a prefecture ranking page, then:
# goto https://golf-jalan.net/<gc-code>/?playScheule=2026/09/15&playMonth=8&playDate=15#h2_calendar
# (playMonth is 0-indexed; playScheule is the site's spelling). CLICK the
# matching calendar day cell before capturing — URL params alone are not enough.
# Never /browse into /reserve/ (robots-disallowed); the plan url is for humans.
bun scripts/jalan-golf-parse.ts --file /tmp/jalan-capture.html --play-date 2026-09-15 --course-url "https://golf-jalan.net/<gc-code>/" > /tmp/jalan.json
```

### Mode B — region + date sweep

Clarify the prefecture/area, date, and budget. Run GORA by `--prefecture` (or
`--area-code`). Jalan is per-course, so pick a few candidates from a ranking
page rather than scraping the whole prefecture. PGM/Accordia/GDO are optional
triage — not part of the recommended ranking until calibrated.

```bash
bun scripts/rakuten-gora-search.ts --play-date 2026-09-15 --prefecture 東京 --hits 30 --cache > /tmp/gora.json
```

### Compare

```bash
bun scripts/compare.ts /tmp/gora.json /tmp/jalan.json --top 10 --players 2
```

`--top N` limits **each** of comparable and provisional to N rows (not one
combined list). `--players N` drops listings whose known minimum party size
is above N. Add `--json` for structured output.

### Present

Read the sections literally:
- **Comparable totals** — the only true ranking (tax-included price + known
  cart fee, no from-prices). Recommend from here.
- **Provisional** — listing price only (unknown cart fee/tax, or a
  from-price). Useful signal, NOT directly comparable to totals.
- **Sold out / no availability** — excluded from ranking; never recommend as
  cheapest.
- **Possible same course across sources** — grouped by normalized name +
  prefecture; explicitly heuristic — verify before treating as the same
  course, never sum or merge prices across a group.

## Politeness / limits

- All HTTP goes through a shared client with timeout, capped exponential
  backoff honoring `Retry-After`, and a descriptive User-Agent.
- GORA guidance is ~1 request/second per developer ID — the script sleeps
  ~1.1s between GORA calls. Still use `--cache` while iterating.
- The four scraped sources have no documented rate limit at all — that means
  no safety net, so keep capture volume low and deliberate; parse pages you
  actually navigated to via `/browse`, do not hammer them.
- **GDO is explicitly best-effort and non-fatal.** If a capture fails or the
  page is blocked/CAPTCHA'd, skip it and continue — do not retry
  aggressively. `gdo-parse.ts` emits `[]` on any unparseable input by design.
- **Accordia**: never fetch a `gid=` or `/global/` path that robots.txt
  disallows. `--mode course` rows are from-prices, not bookable slots.

## Scripts

- `scripts/rakuten-gora-search.ts` — Rakuten GORA course + plan search (API). `--prefecture` maps to `--area-code`.
- `scripts/jalan-golf-parse.ts` — じゃらんゴルフ course-detail-page plan-list parser, calibrated (`--file`/stdin HTML; JSON is an unverified fallback and warns on stderr).
- `scripts/pgm-parse.ts` / `scripts/accordia-parse.ts` / `scripts/gdo-parse.ts` — uncalibrated capture parsers. Stderr `0 usable rows` means markup mismatch, not empty inventory. GDO never throws.
- `scripts/compare.ts` — merge + rank + group. `--top N --players N --json`.
- `scripts/lib/` — shared contract, HTTP client, cache, prefecture map, helpers.
