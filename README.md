# golf-jp

Find and compare golf course tee-time prices in Japan — as a [Claude Code](https://docs.anthropic.com/en/docs/claude-code) skill or a standalone CLI.

Searches five booking sources (Rakuten GORA, Jalan Golf, GDO, PGM, Accordia Golf), normalizes every listing into one shape, and produces a single ranked price comparison.

> **Price research only.** This tool never submits a reservation, enters payment details, or completes a booking. Every result's `url` is for a human to open and finish themselves — no script here POSTs a booking form or handles payment info.

## Source status

| Source | Access | Status |
|--------|--------|--------|
| Rakuten GORA (楽天GORA) | Official API | **Calibrated** — verified end-to-end against real credentials and live bookings |
| じゃらんゴルフ (Jalan Golf) | Browser capture of the course-detail page | **Calibrated** — verified against a real capture |
| GDO (ゴルフダイジェスト・オンライン) | Browser capture, best-effort | Uncalibrated — anti-bot defenses on the live site; parser degrades to `[]` if blocked, never fails the whole run |
| PGM (Pacific Golf Management) | AJAX endpoint or capture | Uncalibrated — field mapping is a best-effort guess pending a real capture |
| Accordia Golf | Static fetch (course list) / AJAX or capture (pricing) | Uncalibrated — `--mode course` gives from-prices only, not bookable tee times |

Only trust "uncalibrated" sources for triage. See [`docs/providers.md`](docs/providers.md) for exactly what's been verified and how.

## Install

Requires [Bun](https://bun.sh/) v1.0+.

```bash
git clone https://github.com/hitori-studio/golf-japan-skills.git ~/.claude/skills/golf-jp
cd ~/.claude/skills/golf-jp
bun install
```

If you're using this as a Claude Code skill, that's it — Claude will discover it automatically from `~/.claude/skills/golf-jp/SKILL.md` and can be asked things like:

> Find the cheapest 18-hole tee time in Nagano next Saturday, before 8am.

If you just want the CLI, everything below also runs standalone with `bun scripts/<name>.ts`.

## Setup: Rakuten GORA credentials

Only GORA needs credentials — the other four sources need none. Create `~/.local/secrets/golf-jp.env`:

```bash
mkdir -p ~/.local/secrets
cat > ~/.local/secrets/golf-jp.env <<'EOF'
RAKUTEN_APP_ID=your-application-id
RAKUTEN_ACCESS_KEY=your-access-key
EOF
```

1. Sign in at https://webservice.rakuten.co.jp/ and create (or reuse) an app to get an **applicationId** and **accessKey**.
2. If you get `403 CLIENT_IP_NOT_ALLOWED`: your app has an IP allowlist configured in its dashboard that doesn't include wherever you're running this — add your IP or remove the restriction.

Credentials always live outside this repo (`~/.local/secrets/`, not `.env` inside the project), so cloning or forking this repo never risks leaking a key. See [`docs/setup.md`](docs/setup.md) for the full walkthrough, including how to capture the other four sources via a browser.

## Usage

### Rakuten GORA — official API

```bash
# By prefecture + date
bun scripts/rakuten-gora-search.ts --play-date 2026-08-22 --prefecture 長野 --hits 30

# By course name (resolves to a golfCourseId first)
bun scripts/rakuten-gora-search.ts --play-date 2026-08-22 --course "志賀高原カントリークラブ"

# Cache results while iterating (30min default TTL)
bun scripts/rakuten-gora-search.ts --play-date 2026-08-22 --prefecture 東京 --cache
```

Each result includes a real per-date booking link (`plan.callInfo.reservePageUrlPC`), the tax-inclusive total, and — when the plan's price breakdown checks out exactly (`price === basePrice + salesTax + courseUseTax + otherTax`) — a confirmed `cartFeeJpy: 0` that lets it land in `compare.ts`'s trustworthy "Comparable" bucket instead of "Provisional".

### Jalan Golf — calibrated course-detail scrape

Jalan has no API and no search JSON endpoint — pricing lives on each course's own detail page for a specific date, and getting there reliably takes one extra step (see the じゃらんゴルフ section of [`docs/providers.md`](docs/providers.md) for why):

```bash
# 1. Find the course's gc-code via a prefecture ranking page, e.g.
#    https://golf-jalan.net/course/kanto/chiba/  ->  https://golf-jalan.net/gc00960/

# 2. Using the /browse skill (or any browser), navigate to:
#    https://golf-jalan.net/gc00960/?playScheule=2026/08/22&playMonth=7&playDate=22#h2_calendar
#    then CLICK the matching day cell in the on-page calendar — URL params
#    alone aren't reliably enough — and save the resulting page HTML.

# 3. Parse the capture:
bun scripts/jalan-golf-parse.ts --file capture.html --play-date 2026-08-22 \
  --course-url "https://golf-jalan.net/gc00960/"
```

The parser itself double-checks the capture's date label against `--play-date` and fails with a clear message if they don't match, rather than silently returning the wrong day's prices.

### Compare across sources

```bash
bun scripts/compare.ts /tmp/gora.json /tmp/jalan.json --top 10 --players 2
```

```
# Tee-time comparison — 26 listings (24 comparable, 0 provisional, 2 sold out)

## Comparable totals
_Ranked by price + cart fee. Only tax-included prices with a known cart fee,
excluding from/minimum prices. This is the only true ranking — recommend from here._

| # | Total | Price | Cart fee | Source | Course | Plan | Date | Time | Stock | URL |
|--:|------:|------:|---------:|--------|--------|------|------|:----:|:-----:|-----|
| 1 | ¥6,600 | ¥6,600 | ¥0 | gora | 中央道晴ヶ峰カントリー倶楽部【ＰＧＭ】 | 薄暮プレー☆風呂・ロッカー利用不可 | 2026-08-22 | ? | ✓ | https://booking.gora.golf.rakuten.co.jp/... |
| 2 | ¥7,450 | ¥7,450 | ¥0 | gora | 望月リソルゴルフクラブ | ９H！午後のハーフプレー | 2026-08-22 | ? | ✓ | https://booking.gora.golf.rakuten.co.jp/... |
...
```

`--top N` limits each of the comparable/provisional sections independently. `--players N` drops listings whose known minimum party size exceeds N (unknown party sizes are kept — never guessed). `--json` gives structured output instead of the markdown table.

Note that GORA and scraped sources don't publish an exact clock time in search results — only a plan's own booking page shows real start times (`booking.gora.golf.rakuten.co.jp/rsv/slcttime/...`). If start time matters, open the top candidates' links directly rather than trusting a plan title like "早朝" (early morning) at face value — titles aren't always accurate to the minute.

### Cross-source course matching

Golf courses have no barcode-equivalent universal ID, so `compare.ts` groups "possibly the same course" by a normalized name + canonical prefecture (千葉県 / 千葉 / Chiba all collapse to the same key). This is a **heuristic, not a guarantee** — always verify before treating two rows from different sources as literally the same course. It's been validated in practice: the same course and plans have shown up on both GORA and Jalan at matching prices.

## Development

```bash
bun install
bun test          # 28 tests across compare, format, parse, prefecture, types, GORA, Jalan
bunx tsc --noEmit -p tsconfig.json
```

See [`SKILL.md`](SKILL.md) for the full workflow Claude follows, and [`docs/providers.md`](docs/providers.md) / [`docs/setup.md`](docs/setup.md) for per-source field mappings and capture walkthroughs.
