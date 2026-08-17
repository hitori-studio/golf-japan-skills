# Setup

## Install dependencies

```bash
cd ~/.claude/skills/golf-jp
bun install
```

Scripts run with `bun` (native TypeScript, built-in fetch + SQLite).

## Credentials

Only Rakuten GORA needs credentials. Create `~/.local/secrets/golf-jp.env`
(one `KEY=VALUE` per line):

```
RAKUTEN_APP_ID=xxxxxxxx-xxxx-xxxx-xxxx-xxxxxxxxxxxx
RAKUTEN_ACCESS_KEY=xxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxx
```

**Try reusing kakaku-jp's credentials first.** `scripts/lib/env.ts` loads
`~/.local/secrets/golf-jp.env` and then falls back to
`~/.local/secrets/kakaku-jp.env` — if you already set up Rakuten Ichiba
credentials for kakaku-jp, GORA may work with the same `applicationId`/
`accessKey` with no extra setup, since it's the same Rakuten Developer
account. Only register a separate GORA-specific app if calls fail with an
authorization error while Ichiba calls succeed — that indicates the GORA API
product needs separate enablement at https://webservice.rakuten.co.jp/.

### Rakuten GORA

1. Sign in at https://webservice.rakuten.co.jp/ and create (or reuse) an app.
2. Copy the **applicationId** and the **accessKey**.
3. If `GoraPlanSearch` returns an authorization error despite valid Ichiba
   credentials, check the app dashboard for a GORA-specific product/API
   enablement step.
4. **If you get `403 CLIENT_IP_NOT_ALLOWED`** (a different error from a bad
   credential): the app has an "Allowed IP addresses" restriction in its
   dashboard that doesn't include wherever you're running this from. Either
   add that IP or remove the restriction entirely — this was hit and fixed
   live during calibration (2026-08-17).

This source is calibrated: verified working end-to-end against real credentials
on 2026-08-17 (Nagano, areaCode=20) after fixing a wrong endpoint host and
substantially restructuring the response parsing to match GORA's real nested
`Items → planInfo → plan → callInfo` shape (it is not a flat plan list) — see
`docs/providers.md` for the full field mapping and what was fixed.

### Jalan Golf, GDO, PGM, Accordia Golf

No credentials. All four are captured via the `/browse` skill (or, for
Accordia's `--mode course` and PGM's `--ajax-url` once discovered, a direct
fetch) and parsed from a file or stdin — see `docs/providers.md` for the
capture walkthrough per source.

## Browser-capture walkthroughs (via `/browse`)

**Jalan Golf** is calibrated against a real page structure (see
`docs/providers.md`) — its flow is specific, not a generic XHR capture:

1. Find the course's gc-code: `/browse` to a prefecture ranking page (e.g.
   `https://golf-jalan.net/course/kanto/chiba/`) and read off a course's
   `https://golf-jalan.net/gc<NNNNN>/` link, or search by name.
2. `/browse goto` `https://golf-jalan.net/gc<NNNNN>/?playScheule=YYYY/MM/DD&playMonth=<M-1>&playDate=DD#h2_calendar`
   (`playMonth` is 0-indexed — September is `8`).
3. **Click the matching day cell in the on-page calendar** even though the
   URL already encodes the date — loading via URL params alone was observed
   to sometimes leave a different/default date's plans rendered. Confirm the
   page text contains `"MM月DD日のプラン"` matching your target date before
   moving on.
4. Save the full page HTML (`/browse html`) to a file.
5. `bun scripts/jalan-golf-parse.ts --file <path> --play-date YYYY-MM-DD --course-url "https://golf-jalan.net/gc<NNNNN>/"`
   — the script itself double-checks the capture's date label against
   `--play-date` and dies with a clear message on mismatch.

Note: `www.golf-jalan.net` did not resolve in testing; use `golf-jalan.net`
(no `www`).

For PGM, Accordia (`--mode price`), and GDO — none of these have been
calibrated against a real capture yet, so the general pattern is:

1. `/browse` to the site's search page and perform a real search (course
   name or region + play date).
2. Inspect the network panel for the XHR/fetch call that returns the actual
   results (JSON is strongly preferred over HTML — more stable fields), or
   fall back to the rendered HTML if no such call exists (as turned out to be
   the case for Jalan Golf above).
3. Save that response body to a file (e.g. under `/tmp`).
4. Run the matching `*-parse.ts --file <path>` (each script's header
   documents its exact flags) and calibrate the selectors/field mapping
   against what the capture actually contains, same as was done for Jalan.

For **PGM**, once you've found the results endpoint's URL (and method/body if
it's a POST), you can skip steps 1-3 on subsequent runs and call
`pgm-parse.ts --ajax-url <url>` directly — cheaper than re-capturing each
time. The same applies to **Accordia** `--mode price` if you locate its
internal `/api/...` endpoint.

For **GDO**: if the browser session hits a block/CAPTCHA page instead of
results, stop — do not retry aggressively. Feed `gdo-parse.ts` whatever you
did capture (or nothing); it degrades to `[]` rather than failing the whole
comparison.

## Verifying

- Missing/blank Rakuten keys → `rakuten-gora-search.ts` exits with a clear
  `error: Missing credential ...` message referencing both env files; other
  scripts keep working.
- Rate limits: GORA ≈ 1 req/s per developer ID (the script sleeps ~1.1s
  between GORA calls). Prefer `--prefecture 長野` over memorizing area
  codes. The scraped sources have no documented rate limit — keep volume
  low, and use `--cache` while iterating.

`bun test` in this directory covers ranking, prefecture identity, GORA
price-identity, and the Jalan HTML fixture.

## Cache

`--cache` stores normalized results in `~/.cache/golf-jp/cache.db`
(bun:sqlite) keyed by a canonical serialization of every result-affecting
option. `--ttl <seconds>` controls freshness — **default 1800s (30 minutes)**,
deliberately shorter than kakaku-jp's 3600s default, since tee-time
inventory/pricing changes faster than e-commerce catalog prices. Delete the
file to reset.
