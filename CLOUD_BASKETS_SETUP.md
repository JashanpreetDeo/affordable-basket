# Affordable Basket: cloud-saved baskets

Install this AFTER the Supabase Login update. Your existing Supabase project URL and publishable key remain in .env. No new runtime dependency or service-role key is needed.

## 1. Create the database table and owner rules

Open your Supabase project: SQL Editor > New query.
Open supabase/cloud-baskets.sql from this ZIP in VS Code, copy the WHOLE file into SQL Editor and click Run. The script uses a transaction, creates the basket_cloud_lists table, validation function, owner-only Row Level Security policy and revision-aware save function. It is safe to rerun for this schema. Do not disable RLS or add an all-users policy.

These changes are prepared and locally tested, but have NOT been applied to your hosted Supabase project by this update. This step is required before cloud saves work.

## 2. Install the website changes

Back up the project. Copy the included src, tests and supabase folders into your existing project beside package.json; replace included files. Keep .env and existing server/shared files. Restart the website and API terminals normally. Requires the SDK installed by the previous login update.

## 3. Use the feature

- Log in and open Your basket. The app keeps your working list separately for each account and postal code.
- For an existing guest list, click Use guest basket. This copies that device's guest list into your current account workspace without deleting the guest copy. Then click Save basket.
- Save basket stores the current list under your account and postal code. Saving is explicit, not automatic. Edits remain on the device until you save again.
- On another device, log in with the same account and select the same postal code. Open Your basket and click Load saved basket. If the device already has a list, replacing it requires confirmation.
- Check for updates reads the cloud version without replacing the working list. Saving afterwards intentionally replaces that version with your current list. For concurrent-edit conflicts, load the saved basket before saving, or check for updates if you intentionally want to keep your local list and replace the newer cloud version.
- Saving an empty list over an existing cloud basket asks for confirmation.
- Logging out restores the guest workspace. Account A's list is not loaded into Account B. Working account lists remain scoped in browser storage; use private browsing or clear browser data on a shared computer if needed.

This version stores ONE current basket per user per postal code, not named basket collections or comparison history. Approved alternative choices and their custom counts remain comparison-session choices and are not cloud saved.

## 4. Prices and product details

Cloud saves include product IDs, quantities and small display snapshots (name, package size, brand/store label and photo/source URLs). They do not include prices, Apify tokens or authentication tokens.

When a different computer has not retrieved those products yet, the basket still displays saved names/photos. Prices are marked as needing an update. Search for those products locally before comparing. A saved snapshot never becomes a trusted product match or price record, and loading a basket never starts a paid search.

## 5. Manual checks on YOUR hosted project

1. Log in as account A. Use a test basket, Save, refresh, Load and verify items/quantities.
2. In Supabase Table Editor, inspect basket_cloud_lists: owner_id is named user_id; postal_code is compact; items contain display snapshots, not prices.
3. In another browser/device, log in as A with the same postal code and Load. Names/photos should appear even if prices need searching.
4. Switch to another postal code: it must not load the first area's basket.
5. Log out and create/log in as account B. Account A's list must not appear. Log back into A to restore its workspace.
6. Open A in two browser windows. Load the same revision, save a change in one, then save from the other. The second save must report that the basket changed and preserve its working list.
7. Signed out, cloud actions should disappear. User B API credentials must not read or mutate A's row. Do not use an administrator/service-role key when testing RLS.

## Validation performed

- Six offline client-service tests: validation, safe snapshots, user/postal-scoped reads, expected revisions, account switching and safe failure messages.
- Two integration tests using a real PostgreSQL WASM engine (PGlite), applying this exact migration with simulated Supabase auth.uid(): valid persistence/revisions, invalid payloads, duplicate products, RLS isolation for two users, cross-account read/update/delete/insert denial, anonymous denial and RPC owner binding.
- DOM integration checks with mocked cloud service: no automatic overwrite, Save, Load, guest import, concurrent edit conflict, network failure and guest mode.
- Storage checks: separate guest/account/postal keys; saved snapshot prices never count toward totals.
- Production build passes. No hosted Supabase data or accounts were accessed by these tests, so the live checks above remain necessary.

Client tests (no extra packages):

```powershell
node --test tests/cloud-basket-service.test.js
```

Optional integration-test tools (development only):

```powershell
npm.cmd install --save-dev @electric-sql/pglite jsdom
node --test tests/cloud-baskets-db.test.mjs
node tests/cloud-baskets-ui-check.mjs
node tests/basket-storage-check.mjs
npm.cmd run build
```

## Code map

- src/account-session.js: observes account changes; account change remounts the shopping workspace, preventing state carry-over.
- src/cloud-basket-service.js: validates/sanitizes saved lists, verifies current user and calls Supabase.
- src/CloudBasketControls.jsx and cloud-baskets.css: explicit save/load/guest-copy UI and conflict/error handling.
- src/App.jsx: account-scoped local storage, controls on basket page and display-only snapshot fallback.
- src/AccountMenu.jsx: updates account panel wording for cloud baskets.
- supabase/cloud-baskets.sql: database table, input constraint, owner-only RLS and transactional save with revision check. RPC checks expected owner against auth.uid(), including session-switch races.

## Scope

Grocery searches and saved retailer prices are still served by Express/JSON. Authentication and cloud baskets use Supabase. Supabase RLS is the protection for private basket rows; the existing Express grocery routes are not made private by this feature. No backend secret belongs in a VITE_ variable.

Official reference: https://supabase.com/docs/guides/database/postgres/row-level-security
