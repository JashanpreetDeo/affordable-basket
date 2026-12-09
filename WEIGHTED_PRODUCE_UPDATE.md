# Weighted groceries update

This update adds loose, weight-priced groceries to the existing Affordable Basket prototype. It also fixes the store filter so that a returned product stays visible when its price is unavailable.

## Install

1. Back up your project folder.
2. Copy the included `src`, `shared` and `server` folders into your existing project, beside `package.json`. Replace the included files. Keep your existing environment settings and other project files.
3. In your Supabase project, open **SQL Editor**, paste `supabase/cloud-baskets.sql`, and select **Run**. Run this updated SQL even if you already set up cloud baskets. It allows the basket JSON to include a weight. It preserves existing baskets, account ownership rules and revision checks.
4. Stop both running terminals with **Ctrl+C**. From your project folder, restart them in separate terminals:

   ```powershell
   npm.cmd run api
   ```

   ```powershell
   npm.cmd run dev
   ```

5. Reload the website with **Ctrl+Shift+R** and search **apples** once. A new search uses the usual Apify search flow. Old cached products cannot gain missing weight-price fields merely by reloading the page.

No new runtime dependencies or API keys are required.

## What you can now do

- Find loose apples at No Frills, Superstore and Save-On-Foods, alongside fixed-price bags.
- See an estimated price per kilogram rather than treating an average apple price as a package price.
- Choose a target weight, such as **0.5 kg**, before adding a loose product.
- Edit that weight on the basket page. The subtotal updates immediately.
- Compare the same requested weight at stores with confirmed equivalent produce listings.
- Save and reload the chosen weight with your account's cloud basket.
- Use suitable alternatives from the same produce commodity. A replacement's price follows its own selected weight or package count. Bags and loose produce remain different products.

Loose items are estimates: their actual weight and checkout price can differ. For Save-On-Foods products sold by the piece at an average weight, the selected kilograms represent a shopping target, not a promise that the retailer will supply an exact weight.

## What caused the issue

The old catalogue required every product to have a package size. Loblaws loose apples had `package_size: null`, so those products were dropped. Save-On-Foods supplied `selling_type: by_unit_average_weight`, which the package-only pricing rules rejected. Its displayed size was an average apple weight, not a fixed package.

The old filter also looked for an eligible price to decide which store owned a product. Products without usable prices therefore vanished from their own store filter. The updated filter uses the product's branch ID.

## Pricing rules

Only an explicit weight selling mode enables weight pricing. A fixed-price bag remains a package even when it also has a comparison price per 100 g.

- Save-On-Foods: prefer the explicit `pricing_unit_price` and mass `pricing_unit`, such as $4.99/lb. Cross-check the structured `parsed_unit_price` when supplied.
- Loblaws: use structured `parsed_unit_price`, such as $8.36/kg. Do not treat its average `price` with `price_unit: ea` as a kilogram rate.
- Support g, kg, lb and oz. Convert using exact mass factors, then round the requested line total to cents once. Rounded secondary rates may differ within their stated cent precision.
- Do not divide an average price by an average item weight to invent a billing rate. Missing, malformed or conflicting weight rates leave the product visible with an unavailable price.
- Keep availability, postal area, branch, freshness, sale dates and loyalty checks. Package-count promotions and limits are not applied to kilograms without known weight-specific terms.
- Recover a missing fixed package size only from structured package fields or one explicit mass/volume package size in the product name. Ambiguous package descriptions remain unconfirmed.

The basket stores `quantity: 1` plus integer `weightGrams` for a weighted line. A packaged line keeps its existing integer package quantity and has no `weightGrams`. Prices are not stored in cloud basket snapshots.

## Matching rules

Loose produce uses a separate identity path. A short PLU from a reported PLU/UPC field is kept as a PLU; the code does not turn it into a manufacturer barcode or infer it from a product ID.

Cross-store produce matching requires an agreeing reported PLU, specific produce category, normalized variety description, growing method and relevant brand evidence. Sources and postal area must be valid. Explicit contradictory size evidence blocks the group, including when another listing omits its size. Different PLUs, varieties, organic status and branded products do not silently become identical matches. Missing identifiers can still be handled through an explicitly selected alternative when the saved category and pricing evidence support it.

This does not perform a live IFPS registry verification or guarantee that every produce listing will match. Category metadata or reliable identifiers can be missing, and search limits still affect what gets returned.

The same pricing and amount handling applies to other groceries explicitly sold by weight. Automatic cross-store identity matching in this update is limited to the produce evidence described above; it does not infer matching cuts of meat from similar names.

## Check with the supplied exports

The two apples exports contain **60 products**, including **31 loose weight-priced listings**. Offline normalization keeps all 60 product identities and 56 eligible prices. Four listings are reported unavailable at their branches and do not receive buyable prices.

For **500 g of Honeycrisp apples**, the supplied observations give:

| Store | Reported weight rate | Estimated total |
| --- | --- | --- |
| No Frills | $8.36/kg | $4.18 |
| Superstore | $8.80/kg | $4.40 |
| Save-On-Foods | $4.99/lb | $5.50 |

These are checks against your exported observations, not a claim about prices at a later time.

To check the app, select each store filter after the new apples search. Add 0.5 kg of Honeycrisp apples, open the basket, change the weight, and open Compare basket. Where the same produce identity is confirmed, all stores use the same target grams. Changing a weight or filter does not start a new search.

## Developer checks

The included tests use local exports, mocked network responses and a local PostgreSQL-compatible engine. They do not start Apify runs or modify a live Supabase project.

```powershell
npm.cmd test
node --test tests/cloud-baskets-db.test.mjs
node tests/weighted-produce-ui-check.mjs
node tests/pricing-ui-check.mjs
node tests/cloud-baskets-ui-check.mjs
node tests/basket-storage-check.mjs
node tests/saved-basket-refresh-ui-check.mjs
npm.cmd run build
```

The optional DOM/database test scripts use `jsdom`, `esbuild` and `@electric-sql/pglite`. If they are not already installed in your development project, install them as development dependencies before running those scripts. The app itself does not require them.

Primary field references: [Loblaws Actor output](https://apify.com/yugenox/loblaws-grocery-scraper/output-schema), [Save-On-Foods Actor output](https://apify.com/yugenox/save-on-foods-scraper/output-schema), [IFPS PLU overview](https://www.ifpsglobal.com/plu-codes).
