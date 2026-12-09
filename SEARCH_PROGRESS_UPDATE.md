# Search loading and early basket access

Apply this update after the weighted-produce update.

## Install

1. Back up your project folder.
2. Copy the included `src` and `server` folders into your existing project, beside `package.json`. Replace the included files. Keep your environment settings and the other project files.
3. Stop both terminals with **Ctrl+C**, then restart in separate terminals:

   ```powershell
   npm.cmd run api
   ```

   ```powershell
   npm.cmd run dev
   ```

4. Reload the website with **Ctrl+Shift+R** and try a search.

This update does not require Supabase SQL changes, a new API key or new runtime dependencies. Install all the included runtime files together; changing only the button would leave the backend waiting for the other scraper.

## What changes

- The Search button has a spinner. A loading panel shows No Frills, Superstore and Save-On-Foods as searching, ready or unable to load.
- Skeleton product cards appear while the search has no results to display.
- A completed scraper's checked results are saved immediately. Its available products can be added to the basket while the other scraper is still running.
- Basket quantities, weights and removals work during a normal product search. Later results update the catalogue without replacing your basket selections.
- Comparison waits for the active search to finish, so the app does not announce a winner while other store prices are still arriving.
- Reloading the page resumes checks on the same search and keeps the basket.
- A failed retailer does not discard another retailer's completed results. Repeated progress-check failures pause automatic checking; **Check again** resumes with the same run IDs.
- Animations stop for browsers requesting reduced motion; the loading text and store statuses remain visible.

## When results become usable

The current setup uses two existing Apify runs: one for Save-On-Foods and one covering both No Frills and Superstore. This update keeps those two runs and their existing limits. No Frills and Superstore may therefore become ready together.

The app can show rows already published by a running scraper as previews. Those rows become buyable only after that scraper succeeds, the dataset has been retrieved and checked, and the results have been saved. A provider's successful status alone is not enough to confirm its products. This avoids using incomplete or failed-run prices in basket totals.

The interface cannot display products that the scraper has not published yet. The animation indicates ongoing work; it does not invent a percentage or make the retailer search itself faster.

## Files

| File | Purpose |
| --- | --- |
| `src/App.jsx` | Enables ready products and basket editing during normal searches, preserves selections, resumes checks and holds comparison until completion. |
| `src/SearchProgress.jsx` | Spinner, store statuses and skeleton cards. |
| `src/search-progress.css` | Loading animation, responsive layout and reduced-motion support. |
| `src/search-progress-view.js` | Combines confirmed ready products with the other scraper's previews without promoting unconfirmed prices. |
| `server/apify-progress.js` | Checks existing runs independently, avoids a slow provider holding up another, and caches completed datasets. It does not create extra runs. |
| `server/grocery-search.js` | Saves each completed provider as soon as available and reports ready product IDs. |
| `server/grocery-catalog.js` | Keeps the current search's tracking metadata with independently saved results. |

Paid search starts remain in the existing explicit Search flow. Progress checks, basket edits and page navigation do not start additional runs. The normal account-basket price-update process retains its existing edit lock while it refreshes a loaded basket.

## Validation

The new tests cover independent completion, safe previews, save failures, provider failures, wrong-run rejection, caching, repeated clicks, early basket use, editable weight, reload/resume and delayed comparison.

The React integration check runs the real page, background search manager and JSON catalogue with mocked scraper responses. It adds a ready Save-On-Foods product, changes its weight to 0.75 kg while Loblaws is still running, reloads, and confirms that the same weight remains when final comparison becomes available. Only one search POST is made.

```powershell
npm.cmd test
node tests/progressive-search-ui-check.mjs
node tests/weighted-produce-ui-check.mjs
node tests/pricing-ui-check.mjs
node tests/saved-basket-refresh-ui-check.mjs
npm.cmd run build
```

The optional DOM test scripts require the development test packages used in previous updates (`jsdom` and `esbuild`). Tests do not start paid Apify runs or access a live Supabase account. Existing API authentication, local-search restrictions and spending controls remain in place.
