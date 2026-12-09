# Automatic saved-basket price updates

Install this after the General Grocery Pricing update. It uses the existing background grocery-search endpoints and Supabase basket setup. No database migration, API key change, backend route change or new runtime dependency is needed.

## Install

1. Back up your project.
2. Copy the included `src` and `tests` folders into your existing project beside `package.json`, replacing the included files.
3. Restart `npm.cmd run api` and `npm.cmd run dev` in separate terminals.
4. Log in, open Your basket and click Load saved basket.

## Behavior

Loading restores the saved products and quantities immediately. The app then reads the server's saved catalogue. It uses each price's actual collection time, not the basket's save date.

- Prices younger than 24 hours are reused when otherwise eligible.
- At 24 hours or older, or when prices are missing/invalid/expired, the app plans searches for the affected saved items. Known equivalent packages with stale prices at active comparison branches can also trigger an update.
- Searches use saved product names, manufacturer brands and package sizes; they are not specific to bread, eggs, milk or any other grocery.
- Equivalent/duplicate searches are combined when evidence permits. Searches run sequentially through the existing backend. If one query also updates another basket item, the unnecessary remaining search is skipped.
- The website shows progress and recalculates the subtotal from eligible returned prices. Final comparisons are held while the automatic update runs.
- Freshness is checked when Load saved basket is clicked. This is not an always-running daily scheduled task, and it does not promise every price changes in real time.
- Current API availability and retailer search coverage still apply. An item that cannot be updated remains in the basket; missing/stale/unconfirmed prices stay excluded from totals and comparisons.
- Changing an internal cached product ID can restore only the same retailer SKU, branch and normalized package. Products are never automatically replaced by a different brand/size. Quantities are preserved.

## Paid searches and duplicate prevention

Automatic updates use the same paid Apify searches as the normal search box, with the backend's existing per-run spending caps. A search can start both grocery providers. More distinct stale items can mean more runs.

No live paid searches were started while implementing or testing this feature.

The app first checks the shared server catalogue to reuse another device's recent results. A browser attempt record is written before each automatic POST, scoped to account, postal code and normalized query. The same automatic query is not started again from that browser within 24 hours, including after an ambiguous or failed POST. Existing server in-flight and cooldown protections also apply. Local attempt records are not a global billing system for a publicly hosted app.

Progress retries use GET only. If progress checks are interrupted, the tracked job is passed to the existing read-only progress monitor; remaining queued searches stop. A reload can continue checking the already-started job. Loading the basket again can check remaining items. Automatic retries do not start another copy of that job.

Stop price updates stops further automatic requests and monitoring; an already-started Actor run may still finish and incur its normal charge. Browser reload may resume read-only monitoring of the tracked run. Signing out/account remount aborts this component's remaining requests; it does not abort an Actor already running.

If browser storage is unavailable, automatic paid starts are disabled because an attempt cannot be recorded. If an automatic update fails or is skipped by the attempt guard, normal manual product searches remain available.

This feature does not automatically save changes back to Supabase. Save basket remains the action for saving the list. Loading an empty list, merely opening the page, or checking cloud metadata does not start a paid search.

## Files

- `src/saved-basket-refresh.js`: freshness planning, query deduplication, attempt guard, sequential search/progress requests and safe SKU rebinding.
- `src/App.jsx`: connects cloud Load to automatic price checks, catalogue updates, subtotal recalculation, progress, cancellation and comparison gating.
- `src/CloudBasketControls.jsx`: awaits the Load action and explains the new 24-hour behavior.
- `tests/saved-basket-refresh.test.js`: 16 offline tests covering freshness boundaries, fresh reuse, missing products, deduplication, sequential jobs, failed/ambiguous starts, read-only retries, area checks, cancellation, storage limits and quantity preservation.
- `tests/saved-basket-refresh-ui-check.mjs`: actual React components with fake API/Supabase, covering no paid start on mount, refresh on stale Load, unchanged quantities, updated subtotal, fresh reload and Stop updates.

## Verification

16 new tests passed. The real-component DOM check passed. Existing cloud-basket, product-price and account-scoped storage DOM checks also passed. The production build passed with Vite's existing large-bundle advisory. Tests used fake responses and an explicit test clock; no real Supabase account, email, retailer call or paid run was used.

Run:

```powershell
node --test tests/saved-basket-refresh.test.js
npm.cmd run build
```

The optional DOM check requires development-only `jsdom` and `esbuild`, as in the earlier UI checks. There are no additional runtime dependencies.
