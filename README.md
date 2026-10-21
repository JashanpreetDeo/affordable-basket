# Affordable Basket

A collaborative prototype for the INFO 4290 implementation project. Grocery prices connects to a controlled Apify refresh and a saved No Frills catalog. Sample demo compares the entire basket across three invented stores. See APIFY_WEBSITE_LESSON.md for the current integration, limits and Windows setup.

## Run the working sample

Requires Node.js 22.12 or later.

```bash
npm install
npm run api
```

In a second terminal:

```bash
npm run dev
```

Open `http://localhost:4173`. The Grocery prices tab starts empty until you refresh using a private APIFY_TOKEN in .env. Choose Sample demo for the 12-product demonstration. Vite proxies `/api` to Express on port 3001. Search or filter the 12 products, change quantities, and compare three complete store totals plus the cheapest per-item split. The basket is saved only in this browser's local storage.

Run `npm test` for comparison and HTTP tests, and `npm run build` to create `dist/client`. After building, `npm start` serves both the UI and API on port 3001.

## Optional MySQL experiment

The prototype runs with sample JavaScript data by default. To test the planned database path, install MySQL 8+, create a local user allowed to create the `affordable_basket` database, copy `.env.example` to `.env`, fill in credentials, then run:

```bash
npm run db:setup
```

Set `DATA_SOURCE=mysql` in `.env` and restart the API. Check `http://localhost:3001/api/health` for `"dataSource":"mysql"`. The schema has `products`, `stores`, and `prices` with foreign keys and prices in integer cents. The seed script is idempotent. It loads the *same invented sample prices* into MySQL; it does not make the data live. MySQL was not required to run the sample demo.

## The calculation to explain

`shared/compare.js` accepts basket lines with a product ID and quantity. For each store, it multiplies every available package price in cents by its quantity. A store with a missing product stays visible but cannot win the *complete basket* comparison. The split calculation selects the cheapest offer for each item and subtracts its sum from the cheapest complete single-store total. This is only a price saving: travel and time costs are not yet calculated.

For example, two milk, one eggs, and one bread total $19.46 at Harbour Market, $19.86 at Penny Pantry, and $20.16 at Northside Grocer. Buying each at its lowest offer totals $18.86, saving $0.60 against Harbour Market before travel.

## External grocery data

Read [APIFY_WEBSITE_LESSON.md](APIFY_WEBSITE_LESSON.md) for this step. The website displays actual returned packages from milk, eggs and butter searches at No Frills 3240. Refresh is manual, cached and capped at US$0.25 per run. Search, baskets and reloads do not start paid requests. Saved prices expire for comparison after 24 hours. The earlier [offline matching lesson](APIFY_MATCHING_LESSON.md) and [single-milk live lesson](APIFY_LIVE_LESSON.md) remain learning exercises.

Implemented: sample search and complete-store comparison; a one-store Apify catalog with package identities, source dates and quantities; controlled refresh, cached reads and error handling. Automated tests simulate provider responses. An authenticated live website refresh has not been verified here.

Planned: reviewed cross-store product equivalence, promotions, broader coverage, travel calculations, accounts, administrator review and deployment. MySQL schema and adapter exist; connectivity remains unverified. The development servers bind to localhost.
