# Show Apify grocery prices on the website

This step connects the browser to a server-side Apify request, a saved catalog, and the existing basket calculation. Start with one No Frills location so actual package identities remain clear. Cross-store product matching is future work.

## Install the update on Windows

1. Stop both VS Code terminals with Ctrl+C.
2. Extract this ZIP. Copy its contents into your existing project folder (the folder with package.json). Replace matching code files. Keep your private .env file.
3. On this laptop, create .env beside package.json if it is missing. Add APIFY_TOKEN= followed by your actual token. Do not use a VITE_ variable for the token and do not send it in a screenshot. DATA_SOURCE can remain sample; the website selects its source through the API.
4. In the project terminal run npm.cmd install, then npm.cmd run api.
5. In a second terminal run npm.cmd run dev.
6. Open http://localhost:4173. Select Grocery prices and click Refresh grocery prices once. Allow about two minutes.

The button runs three searches: 2% milk 4 L, eggs 12 pack, and butter 454 g. It uses No Frills store 3240 and postal code V3S 0C3, requests at most three candidates per term, and sets Apify's maximum-charge parameter to US$0.25 per run. Charges depend on the provider and account. There are no automatic retries. After a failed request, check Apify Runs before trying again. The server enforces a five-minute pause between attempts while running.

Never upload .env, .cache, node_modules, or dist to GitHub. Keep .gitignore and .env.example. The browser's manual upload does not replace reviewing your selected files.

## Read these pieces together

- server/apify-client.js: fetchGroceryPrices sends the fixed, capped request with the token in an authorization header. Existing fetchMilkPrices still supports the earlier single-milk lesson.
- server/grocery-catalog.js: normalizeGroceries creates our products/stores/prices schema from individual product rows. createGroceryCatalog saves accepted results to .cache/apify-catalog.json using an atomic replacement. Failed refreshes leave previous data in place.
- server/app.js: GET /api/catalog?source=apify reads that cache. POST /api/groceries/refresh starts the controlled refresh. POST /api/compare uses the selected source and checks the catalog version and age.
- src/App.jsx: displays returned names, exact sizes, CAD package prices, source links, fetch dates and basket totals. The Grocery prices and Sample demo baskets have separate local-storage keys.

## How to interpret results

Each card represents the actual returned retailer package. A 1 L result for a 4 L search is displayed as 1 L, never relabelled or combined with the 4 L product. Search terms are discovery requests, not verified equivalence rules. This differs intentionally from the earlier milk lesson, which selects only the requested 4 L package.

The website ignores provider basket summaries and best-option summaries. It accepts regular, in-stock, CAD, single-package prices with a valid No Frills source URL and recent timestamp. It excludes sale/member/bundle offers, by-weight prices, invalid prices, and stale or incomplete records. Missing usable searches and excluded-record counts are displayed. A missing result does not establish that the retailer has no stock.

This first live catalog shows one store. Multi-store savings remain available only in Sample demo; real cross-store equivalence is not implemented. No independent retailer-price verification is claimed. Unit prices are labelled per package in the real catalog to avoid inventing measurement conversions. Checkout taxes, delivery fees, travel and promotions are not calculated.

Browsing, changing quantities, reloading the page and restarting the server read the saved catalog without starting paid runs. Saved records keep their provider timestamps. After 24 hours, they remain visible but cannot supply a basket total until refreshed. If another tab refreshes the catalog, a stale-version comparison asks you to reload.

Both development servers bind to localhost. Paid refresh is restricted to local requests with a custom header. This is a local prototype; deploying a public refresh feature requires authentication and server-side budgets.

## Verification

Run npm.cmd test and npm.cmd run build. Tests use the saved export and simulated provider responses, including HTTP refresh-to-comparison flow, package identity, money, cache persistence, failed-refresh preservation, stale/version checks, and charge controls. Tests make no paid calls. An actual token-authenticated refresh on your laptop is still needed to verify the provider end to end.

If Apify returns a timeout, access denial, billing limit, warnings or no usable packages, the website shows an error. Keep the terminal text (without credentials) so we can diagnose it together.
