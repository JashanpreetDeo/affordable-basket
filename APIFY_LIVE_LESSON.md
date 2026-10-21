# Second API coding step: make one live request

Prerequisites: the first matching lesson is in your project, Node.js 22.12 or later is installed, and your real token is saved privately as `APIFY_TOKEN=...` in `.env` next to `package.json`.

## Add and read the two files

- `server/apify-client.js` builds the small input, sends one HTTP request, and checks the response and retailer status. The token is sent only in the authorization header. The `fetchImpl` parameter lets our automated tests simulate Apify without making paid calls.
- `scripts/try-apify-live.js` calls that function and passes its records to the same `selectMilkOffer()` function used in the offline exercise. It prints the selected package price, source and fetch timestamp, or the reason the result cannot be used.

The request searches only for `2% milk 4 L` at No Frills store `3240`, with medium confidence and up to three candidates. The input also requests metadata so we can detect warnings, retailer failures and a reached spending limit. The matching code still ignores the provider's basket-total and best-option summaries.

## Run once in the VS Code terminal

From your `affordable-basket` project root:

```powershell
node --env-file=.env scripts/try-apify-live.js
```

`--env-file=.env` loads the token into `process.env.APIFY_TOKEN`. Do not paste the actual token into the JavaScript, terminal command, chat, or a screenshot.

This command starts a real, chargeable Actor run. It sets Apify's `maxTotalChargeUsd` to `0.10` (USD) and a 120-second Actor timeout. The client waits up to 135 seconds and performs no automatic retries. If it times out or fails after sending the request, check Apify Runs before rerunning: the previous request may already have started a charged run.

The price may differ from the earlier saved `$5.81`. An unfamiliar name, promotion, wrong package, missing metadata, or retailer warning stops automatic selection for this first exercise. A missing match is not proof of missing stock.

## What this step verifies

The project tests exercise the request using simulated responses, including the real saved dataset. They verify the token stays out of the URL/errors, the query stays small, there are no automatic retries, failures remain visible, and the response feeds the existing matcher. They do not verify the real token or an authenticated live run; your terminal run supplies that evidence.

```powershell
node --test tests/apify-client.test.js
```

This is server-side request code exercised from a terminal. The React website still uses the sample catalog. After the live test, the next step is caching and an Express endpoint so the website can read reviewed results without starting a paid scrape on every page load.

## References

- [Apify authentication](https://docs.apify.com/api/v2#authentication)
- [Synchronous run endpoint and spending limit](https://docs.apify.com/api/v2/actor-run-sync-get-dataset-items-post)
- [Actor inputs](https://apify.com/sunny_eternity/canada-grocery-price-comparison)
