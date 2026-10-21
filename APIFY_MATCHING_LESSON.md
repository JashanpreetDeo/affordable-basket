# First API coding step: choose the right milk package

This lesson uses your saved Apify export from October 7, 2026. It makes no network requests and needs no API token. The website still uses the original sample catalog; this is a separate backend exercise.

## Run it in VS Code

Copy the included `server`, `scripts`, `data`, and `tests` files into the matching folders inside your existing `affordable-basket` project. Preserve your other project files. Open a terminal in the project root and run:

```powershell
node scripts/try-apify-milk.js
```

The selected product should be **2% Regular Milk, 4 L, $5.81 CAD**. For two packages, run:

```powershell
node scripts/try-apify-milk.js 2
```

The calculated total should be **$11.62 CAD**. These are prices in the saved export, not freshly verified retailer prices.

## Read the code together

Start in `server/match-milk.js`:

1. `volumeInMillilitres()` turns `4l` and `4000 ml` into the same number: `4000`. It rejects ambiguous package descriptions for review.
2. `plainMilkPercentage()` recognizes the simple milk names found in this export. It does not treat chocolate milk, lactose-free milk, or unfamiliar names as confirmed matches.
3. `selectMilkOffer()` keeps product rows for our exact query, retailer, and store. It ignores the provider's summaries.
4. For each candidate, the function checks the requested size and milk percentage, confidence, currency, availability, and package-price conditions. Rejected rows retain a reason.
5. Only accepted candidates are sorted by package price. The selected offer stores money as integer cents: `$5.81` becomes `581`.

The runner multiplies those cents by the number of packages. Two packages cost `581 * 2 = 1162` cents. Dividing by 100 is only for displaying the total.

## What the real export revealed

| Candidate | Size | Price | Our result |
| --- | --- | --- | --- |
| 2% Milk | 1 L | $5.49 | Reject: wrong size |
| 2% Regular Milk | 4 L | $5.81 | Select: requested type and volume |
| Milk 2% | 1.5 L | $8.09 | Reject: wrong size |

All three have medium provider confidence. The correct-size result has a lower provider match score (0.47) than the other two (0.50), so ranking by that score alone also fails this example.

The export's `basket_summary` reports `$19.39`, the sum of all three alternatives. Its `item_best_options` chooses the 1 L bottle. Neither summary is appropriate for our request for one 4 L package.

## Check the behavior

```powershell
node --test tests/match-milk.test.js
```

These checks use the unmodified export in `data/fixtures/apify-milk-2026-10-07.json`. They cover the observed size and total errors, equivalent volume units, unsuitable milk types, conditional/invalid prices, and rows belonging to another store or query. `npm test` also runs the existing application tests.

## Scope of this first step

This is a narrow rule for plain milk names and single-package, non-promotional prices. It checks the data supplied by the actor; it does not independently confirm the product page, brand, price freshness, or stock. It is not a general grocery matcher or a live API connection.

Before a live import, we still need source-page review, rules for other product types and offers, freshness and retailer-failure handling, and a mapping into our catalog. Save-On-Foods remains unresolved from the earlier run. A missing match must not be interpreted as proof that a store has no stock.
