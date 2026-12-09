# Affordable Basket: broader replacement choices

This patch updates the latest version of your app. It is not a fresh project.

## Install

1. Stop your API and Vite terminals with **Ctrl+C**.
2. Back up your current `shared/basket-alternatives.js`, `src/AlternativesComparison.jsx` and `src/basket-comparison.css`.
3. Extract this ZIP. Copy its **shared** and **src** folders into your existing Affordable Basket folder, beside `package.json`. Merge the folders and replace the included files. Keep your other project files.
4. Confirm this new file exists: `shared/product-classification.js`.
5. Restart the API in one terminal:

```powershell
npm.cmd run api
```

Restart the website in another terminal:

```powershell
npm.cmd run dev
```

No SQL, Supabase settings, API key changes or new application dependencies are needed.

## What changed

The alternative engine no longer depends on the old short list of grocery families. It can use a specific retailer category to support additional product types without adding their names to a list. Specific product names also identify common uses and protect against incorrect retailer categories.

This covers foods, personal care, household products and additional well-described categories. It is the same logic for each retailer, without exceptions for Dove, a particular branch, product ID or price.

Examples:

| Original | Possible replacement | Kept separate |
| --- | --- | --- |
| Ordinary shampoo | Another shampoo, including another bottle size | Conditioner, dry shampoo, combined washes and gift sets |
| Toothpaste | Another suitable toothpaste | Mouthwash |
| Toilet paper | Another toilet-paper package | Paper towels; rolls cannot be converted to sheets |
| Dry dog food | Suitable dry dog food with matching life-stage information | Cat food and wet food |
| AA batteries | Compatible AA batteries | AAA batteries and an unconfirmed battery format |
| A product in a new specific category | A compatible product in that same category | An unrelated product sharing only a broad department |

The app still requires an eligible price from the correct branch and postal code. Expired, unavailable, provisional or otherwise unconfirmed offers stay out of the totals. Conditional pricing follows the existing pricing rules.

Brands and package sizes can differ. Whole-package suggestions cover the requested physical amount when the units can be compared. Counts such as rolls, wipes, pods and diapers are supported; incompatible or unclear units are not converted. The **+** control still selects **one package first**, and you control the quantity. The final comparison identifies selections that buy less than the original amount.

Explicit dietary and sensitive-care labels remain required. The preference switch can allow differences such as organic status, flavour or scent. It does not bypass product-purpose, compatibility, price or explicit dietary/sensitive-care requirements.

Suggestions are ranked by product purpose, name/style similarity, brand, package size and price. After you approve replacements, the final store ranking uses the selected basket totals, including your chosen quantities. Replacements do not become exact product matches.

## The missing-store display is fixed too

A missing replacement for one basket item no longer hides the store's other replacement cards. The page names the unresolved item and keeps the useful choices visible. A store needs a confirmed price for every line before it enters the final price ranking.

The cards keep their photos and horizontal layout. Unselected cards show only **+**. Clicking it selects the replacement and reveals the count and minus control.

## Try your shampoo example

Use your saved results if their prices are still valid; no extra search is needed to inspect valid cached results.

1. Add the Superstore **Daily Moisture Hair Shampoo, 530 ml** to the basket.
2. Open **Compare basket**.
3. No Frills should offer suitable shampoos from its returned results, including the 355 ml Daily Moisture bottle when it has a valid price.
4. Click **+** on a card. Adjust its quantity if needed.
5. Complete the choices for the eligible stores and click **Compare prices**.
6. Change a replacement or quantity and compare again. The winning store updates from the new total.

If an identical product already has a confirmed match at a store, it needs no replacement there.

## Limits that still depend on the data

This does not guarantee a replacement for every item a retailer sells. Suggestions use the products returned and saved by the search, not the retailer's entire inventory. Broad or missing categories, an unclear size, missing current prices or missing compatibility information can still prevent a suggestion.

Medicines, infant formula and some fit-critical spare parts need a closer review rather than automatic recommendations. Specific categories are evidence of a likely purpose, not a guarantee that the retailer's classification is correct. Users still approve their choices and check product labels.

## Included runtime files

- `shared/product-classification.js` — product purposes, category fallback, important compatibility checks and count-unit parsing.
- `shared/basket-alternatives.js` — candidate selection, package calculations, ranking and unresolved-item details.
- `src/AlternativesComparison.jsx` — replacement cards for every missing line, including partially supported branches.
- `src/basket-comparison.css` — styling for the short unresolved-item message.

Your existing API, search manager, cloud basket code and exact-match engine are used as before.

## Verification

The full reconstructed project passed **130 Node tests**, the production build and these offline UI checks:

- New storewide replacements: blocked-branch cards, photos, plus/minus counts, approval gating and recalculated price winner.
- Progressive search: loading animation, early additions and preserved basket state.
- Weighted produce: branch filtering, weight entry, estimated totals and storage.
- Promotions and price totals.
- Automatic saved-basket price refresh.
- Account/guest cloud-basket flows and local storage separation.

The new tests replay your two shampoo exports (60 product rows) with a fixed test clock. These are offline checks, not a new scrape or a live retailer inventory check. No paid Apify run or live Supabase write was started.

To run the new business-rule checks in your project, copy the included `tests` folder as well:

```powershell
node --test tests/storewide-alternatives.test.js
```

The included React UI check also uses `jsdom` and `esbuild` as development tools. They are not needed to use the application.
