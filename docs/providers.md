# Provider details & field mappings

Every provider maps its native payload into `NormalizedTeeTime`
(`scripts/lib/types.ts`). Unknown facts are the literal `"unknown"`, never `0`
or a guessed default.

## Rakuten GORA (楽天GORA) — official API, CALIBRATED

- Docs: https://webservice.rakuten.co.jp/documentation/gora-plan-search and
  `.../gora-golf-course-search`.
- **Endpoint (verified live 2026-08-17):**
  `https://openapi.rakuten.co.jp/engine/api/Gora/<Operation>/20170623` —
  same host pattern as the Ichiba API. An earlier guess used
  `app.rakuten.co.jp/services/api/Gora/...`, which is **wrong** and returns
  `wrong_parameter` for every request; that bug is fixed in
  `rakuten-gora-search.ts`. Overridable via `RAKUTEN_GORA_PLAN_ENDPOINT` /
  `RAKUTEN_GORA_COURSE_ENDPOINT` if Rakuten revises it again.
- Auth: `applicationId` + `accessKey` — same Rakuten Developer account as
  kakaku-jp's Ichiba integration. Try reusing those credentials first (see
  `docs/setup.md`); if `GoraPlanSearch` errors while Ichiba works, the GORA
  API product likely needs separate enablement. **Also note**: a Rakuten app
  can have an "Allowed IP addresses" restriction in its dashboard — a
  request from an unlisted IP fails with `403 CLIENT_IP_NOT_ALLOWED`, a
  different error from a bad credential; remove or update that restriction
  at https://webservice.rakuten.co.jp/ if you hit it.
- Rate limit: ~1 request/second per developer ID — `rakuten-gora-search.ts`
  sleeps ~1.1s between GORA calls (course search + each plan search).
- `--prefecture 長野` (or `東京都` / `Chiba`) maps to GORA `areaCode` via
  `scripts/lib/prefecture.ts` (JIS 1–47). `--area-code` still wins if both
  are set.
- `GoraGolfCourseSearch` resolves a course name to candidate `golfCourseId`s
  (top 5 used); `GoraPlanSearch` is the price engine, required `playDate`.

**Response shape is far more nested than a flat plan list** — verified
against a real live response (areaCode=20 Nagano, 2026-08-22): classic
Rakuten wrapper `Items: [{ Item: <course> }]`, and each course's
`planInfo: [{ plan: <plan> }]` holds the actual plans, each carrying its own
nested `callInfo` (a single object, not an array — holds just the requested
`playDate`'s stock/booking info). `rakuten-gora-search.ts` flattens this
into one `NormalizedTeeTime` row per (course × plan).

Field mapping (course-level fields come from `Item`, plan-level from
`Item.planInfo[].plan`, stock/URL from `plan.callInfo`):

| Normalized | From | Rule |
|------------|------|------|
| `priceJpy` | `plan.price` | required; verified live: `price === basePrice + salesTax + courseUseTax + otherTax` exactly |
| `taxIncluded` | — | always `true` (verified by the sum above) |
| `basePrice` | `plan.basePrice` | ex-tax base green fee |
| `consumptionTax` | `plan.salesTax` | |
| `courseUseTax` | `plan.courseUseTax` | ゴルフ場利用税 — golf-specific, no e-commerce analog |
| `otherTax` | `plan.otherTax` | |
| `mealIncluded` | `plan.lunch` | 1 → true, 0 → false, else unknown |
| `holes` | `plan.round` | a STRING like `"1R"`/`"0.5R"`, not a hole-count number: `"0.5R"` → 9, `"1R"` → 18; anything else (e.g. `"1.5R"` = 27 holes) doesn't fit our 9\|18 union and stays unknown |
| `numPlayers` | `plan.playerNumMin` | the minimum party size |
| `cartType` | `plan.caddie` | 0 → self, 1 → caddy — best-effort; only `0` observed in live sampling so far, verify if a caddy course turns up wrong |
| `cartFeeJpy` | — | **`0` only when this plan's identity holds** (`price === basePrice + salesTax + courseUseTax + otherTax`; omitted `otherTax` counts as 0 for the arithmetic). Otherwise `"unknown"` so the row stays Provisional. Never a blanket `0`. |
| `availability` | `plan.callInfo.stockCount` | `> 0` → true, `=== 0` → false, else unknown. (`plan.callInfo.stockStatus` also exists but its enum values aren't documented — `stockCount` is used instead as the clearer signal.) |
| `url` | `plan.callInfo.reservePageUrlPC` | real per-date booking URL, falls back to `course.reserveCalUrlPC` then a constructed course-page URL |
| `playDate` | `plan.callInfo.playDate` | coerced to `YYYY-MM-DD` (`20260915` / `2026/09/15` accepted); falls back to `--play-date` |
| `cancellationPolicy` | `course.cancelFee` | real free-text policy — surfaced directly since it's genuinely present data, not a guess |
| `startTime` | — | always unknown — `plan.startTimeZone` was empty in every live-sampled plan; real start-time hints (e.g. "10時0分～10時45分のスタート時間限定") sometimes appear as free text inside `plan.other`, but that field is too unstructured to parse reliably and isn't attempted |

No early-bird/twilight field exists in the documented response — that
concept is simply not represented for this source (though some plan
*names*/`other` free text mention 早朝/薄暮 early-morning/twilight framing).

Errors: either a top-level `{error, error_description}` shape or a nested
`{errors: {errorCode, errorMessage}}` shape (both are checked); HTTP 429 =
rate limited (client retries with backoff, then surfaces the error).

## じゃらんゴルフ (golf-jalan.net) — no API, browser-capture, CALIBRATED

Pricing lives on each course's own detail page for a specific date — not a
generic search-results page — and that page is server-rendered HTML once the
right date's plan table has loaded (no real XHR/JSON search endpoint was
found; a `/ajax/knileApi/<gc-code>` call exists but returns an essentially
empty 2-byte body). `jalan-golf-parse.ts` never live-fetches; it parses a
capture taken with the `/browse` skill.

**Calibrated against a real capture (2026-08-17)** of
`https://golf-jalan.net/gc00960/?playScheule=YYYY/MM/DD&playMonth=<M-1>&playDate=DD#h2_calendar`
(`playMonth` is 0-indexed — September is `8`). Navigate the URL, THEN click
the matching day cell in the on-page calendar (loading via URL params alone
was observed to sometimes leave a different/default date's plans on screen)
— the script itself verifies the capture's date-confirmation heading matches
`--play-date` and dies with a clear message if it doesn't.

- robots.txt permits search/listing paths — only `/memRegist/`, `/my/`,
  `/request/`, `/reserve/`, `/searchmap/`, `/favorite/` are disallowed. Never
  navigate/capture those.
- To find a course's gc-code, browse its ranking/listing page first, e.g.
  `https://golf-jalan.net/course/kanto/chiba/` (prefecture-scoped), which
  links to `https://golf-jalan.net/gc<NNNNN>/`.

Real structure (verified against a live capture, not a guess):

| Selector | Gives |
|----------|-------|
| `div.golfCourseHeader[data-golfcd]` | container; `data-golfcd` = gc-code |
| `h1.jsGoflPanelName` | course name |
| `ul.access li.ellipsis-address span` (first span) | address text — prefecture extracted from its leading `XX県`/`XX都`/`XX府`/`北海道` token |
| `div.triangle-arrow-wrap span` | date-confirmation label, e.g. `"09月15日"` — must match `--play-date` |
| `table.planList-oneDay.jscPlanList tbody tr[data-detail-id]` | one row per bookable plan for that date |
| `td.planName a.planName` | plan title (text) + href (`/reserve/start/?clubId=...&detailId=...&ymd=YYYYMMDD...`) |
| `td.planicon .iconList li svg title` | feature keywords, order not guaranteed — matched by substring: `昼食付`/`昼食なし` → meal, `セルフ`/`キャディ` → cart type, `Nホール` → holes, first `N` in an `N・M人`-style title → a numPlayers hint |
| `td.fee .price` | pre-total price → `basePrice` |
| `td.fee .totalPrice` | `"(総額N円)"` — the actual amount charged → `priceJpy` |

No `税込`/`税抜` label exists anywhere on this page, so `taxIncluded` and
`cartFeeJpy` stay honestly unknown — real captures so far have every row
landing in `compare.ts`'s Provisional bucket, never Comparable, until a
source that states tax/cart-fee inclusion explicitly is found. Every row in
this table is a bookable plan for the requested date (no sold-out rows are
ever listed here), so `availability` is set `true` unconditionally.

A JSON input path also remains as a secondary, **unverified** fallback in
`findItemsArray()`/`fromJsonItem()` in case a real XHR endpoint turns up in
a future capture.

## GDO (reserve.golfdigest.co.jp) — no API, browser-only, best-effort

A direct fetch returns **HTTP 403** (active anti-bot posture) — this source
never live-fetches, ever. `gdo-parse.ts` is capture-and-parse only, and on
any unparseable/empty/blocked input it emits `[]` rather than throwing — a
best-effort 5th source that must never block the rest of the workflow. Keep
capture volume very low; if you land on a block/CAPTCHA page, stop, do not
retry. HTML prices are taken only from a `.price` node (never the whole
card text). A stderr `0 usable rows` warning means the guessed selectors
missed — not "no availability". Field names below are a best-effort guess —
VALIDATE against a real capture before relying on this beyond triage. GDO is
known for "HOT PRICE" same-day/day-before discount deals — look for a
discount/deal flag in a real capture and extend the mapping if useful.

## PGM (booking.pacificgolf.co.jp) — no API, AJAX-behind-static-form

The real booking site is `booking.pacificgolf.co.jp` (not the legacy
`www.pacificgolf.co.jp` ASP shell). The search *form* is static HTML
(course-name field `gc_name`, region + date + time-slot filters), but actual
results load via AJAX after submission. `pgm-parse.ts` supports:
- `--ajax-url` (+ `--method`/`--body`): direct fetch of a previously
  discovered results endpoint — discover it once via `/browse` (submit the
  form, inspect the network panel), then reuse the URL directly.
- `--file`: parse a captured JSON/HTML response body.

robots.txt on `booking.pacificgolf.co.jp` is fully open. Field mapping is a
best-effort guess (`gcName`, `planName`, `price`, `cartType`,
`lunchIncluded`, `minPlayers`, `soldOut`) — validate against a real capture.
HTML prices come only from a `.price` node; `0 usable rows` on stderr means
the parser missed the markup, not that PGM has no inventory.

## Accordia Golf (reserve.accordiagolf.com) — no API, mixed static/AJAX

- `--mode course`: **live static fetch** (no browser) of `/golfCourseList/`
  (prefecture/keyword filterable) — these pages are server-rendered HTML.
  Yields plan metadata (weekday/weekend, lunch, cart type, 2-some surcharge)
  and a representative "from" price where shown; rows are stamped with the
  caller's target play date but marked `priceIsFrom: true` and
  `availability: unknown` since the page itself isn't date-specific.
- `--mode price`: date-specific pricing likely comes from an internal
  JSON/AJAX endpoint — an internal `/api/coupon/couponInfoJson`-style
  endpoint is known to exist, suggesting other `/api/...` endpoints back
  date search. Try `--ajax-url` first, else `--file` for a capture.
- robots.txt disallows ~30 specific course IDs (`gid=NNN` patterns) plus
  `/global/`. `accordia-parse.ts` fetches and parses `robots.txt` itself at
  runtime (warns on HTTP failure rather than silently skipping the check)
  and **skips** any resolved `gid` or `/global/` href that matches.
- `--mode course` rows are stamped with the caller's `--play-date` but are
  **not date-confirmed** (`priceIsFrom: true`, `availability: unknown`).
  Do not present them as a bookable tee time.
- A stderr line `0 usable rows ... Markup may not match` means the guessed
  selectors failed — not that Accordia has no courses. Calibrate before
  treating output as prices.

Field/selector names in both modes are a best-effort guess — validate
against a real page/capture before relying on this beyond triage.
