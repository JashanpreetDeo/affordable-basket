# Affordable Basket: Supabase login

This adds Log in in the navbar, sign-up, email confirmation feedback, session restoration, logout and password reset. It keeps the latest simplified replacement cards and grocery flows.

## Install

1. Back up your project. Copy this ZIP's src, tests and scripts folders into the project beside package.json. Replace included files. It expects the latest Simple Alternative Cards update already installed; existing styles, shared code and alternatives components remain.
2. In the VS Code terminal run:

```powershell
npm.cmd install @supabase/supabase-js@2.120.0
```

3. Keep the existing .env with its Apify settings. Ensure it also has the two values shown in ACCOUNT_ENV.example. Use your real publishable key, never a secret/service_role key. The browser key is intentionally public; it is not an authorization bypass.
4. Optional local configuration check (no network calls):

```powershell
node --env-file=.env scripts/check-account-setup.mjs
```

5. Start/restart your normal API and website terminals. Open the address printed by npm run dev.

## Supabase dashboard setup

- Authentication > Sign In / Providers (or Providers): enable Email/password signup. Keep Confirm email enabled. Use at least12 characters for new passwords in the app; set dashboard minimum password length to12 if available so other clients follow the same policy.
- Authentication > URL Configuration: set Site URL to the actual website origin, for example http://localhost:4173/ or http://localhost:5173/. Add that EXACT URL to Redirect URLs. Add the matching http://127.0.0.1:PORT/ too only if you use it. Use the actual port printed by Vite; this ZIP does not change your Vite port. For a deployed site set its HTTPS URL and allowed redirect, including a subdirectory path if applicable.
- This code uses the default Supabase confirmation/recovery links and the client SDK detects auth tokens in the return URL. Keep default email templates for this setup; customized server-side /auth/confirm templates require a corresponding server endpoint not provided here.
- No SQL or public users/password table is needed. Supabase Auth stores its users in the managed auth schema. View accounts at Authentication > Users.

## First real test

1. Click Log in > Create an account.
2. Start with the same email address as your Supabase organization account if custom SMTP is not configured. Enter a NEW app password of at least12 characters, twice. This app account is distinct from your Supabase dashboard login.
3. Click Create account. A pending-email message does not mean the account is already logged in.
4. Open the confirmation email while the website is running, and return to the website. Depending on provider confirmation settings you may be logged in automatically or need to click Log in and enter the credentials.
5. Confirm Account appears in the navbar and your email is shown in its panel. Reload; confirm the session restores. Log out; retry an incorrect password, then the correct one.
6. Test Forgot password with your own email. Follow the email link; Choose a new password should appear. Save a new password and verify login afterwards.

Supabase's default SMTP is restricted to organization/team email addresses and has a low rate limit. To sign up classmates/other addresses, configure custom SMTP in Supabase first. Do not repeatedly retry an email request if rate-limited. Do not disable email confirmation as a public-launch workaround.

## Scope and security

- Authentication only: grocery data remains in saved JSON and the basket remains in browser localStorage. It is NOT yet saved to a user account, separated by account, or synchronized across devices. The account panel states this. Logging out does not erase this guest basket.
- Supabase handles password hashing and authentication; our Express server never receives the account password. The SDK stores/refreshes the browser session. These are SPA browser sessions, not HttpOnly Express cookies.
- Log out revokes the local browser session. Other devices are not logged out by this button. Any access token already issued can remain valid until its normal expiry.
- Guest browsing and existing localhost-only paid searches remain. This login UI does not add authorization to Express endpoints or grant administration rights. Future private basket tables require owner-scoped Row Level Security policies and tests before use. No public data table is created by this update.
- App configuration rejects secret and service_role keys and renders setup errors instead of crashing. It never intentionally logs passwords or tokens. Keep your Apify token server-only and out of VITE_ variables. Keep .env excluded from Git as before.
- Session state in this component is for UI. A future protected backend must validate Supabase JWTs rather than trust a submitted email, user ID or localStorage value.

## Verification performed

- 9 offline auth service tests: key validation, credential validation, signup confirmation, wrong password, successful session response, logout, reset, password update and sanitized errors.
- DOM integration checks with mocked Supabase: signup mismatch/confirmation, incorrect and successful login, logout, password reset request, and subscription cleanup.
- Production build passed with separate account bundle; no live Supabase project requests or emails were sent by these checks. Your real email confirmation, session restoration and recovery links still need the manual tests above.

Run unit tests:

```powershell
node --test tests/auth-service.test.js
npm.cmd run build
```

Optional DOM check (additional test-only package):

```powershell
npm.cmd install --save-dev jsdom
node tests/account-ui-check.mjs
```

## Code map

- src/supabase-client.js: validates public environment configuration and creates the SDK client.
- src/auth-service.js: validation, provider calls and readable errors.
- src/AccountMenu.jsx: navbar account button and accessible native dialog forms.
- src/account.css: account styles.
- src/App.jsx: adds lazy-loaded AccountMenu to existing navbar.

No package.json, lockfile, backend routes or .env are replaced by the ZIP. npm install updates your own package/lock files normally. Include those updates with the source when committing.

## Official references

https://supabase.com/docs/guides/auth/quickstarts/react
https://supabase.com/docs/guides/auth/passwords
https://supabase.com/docs/guides/auth/redirect-urls
https://supabase.com/docs/guides/auth/auth-smtp
