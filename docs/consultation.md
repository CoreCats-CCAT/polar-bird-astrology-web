# Community consultation

The header opens a consultation alongside the current page. The reports, PDFs and images are static. Pages Functions handle requests under `/api/consultation/` only. A static build can display the panel even when the service is unavailable.

## Configure a Pages environment

Bind an environment-specific D1 database as `CONSULTATION_DB` for sessions and one-time login state. By default it also holds the consultation budget. To share one budget across production and preview, bind the same ledger as `CONSULTATION_BUDGET_DB` where it differs from the environment's default database. Keep each environment's login database, OAuth client and auth secret separate. Pages Functions read the published reports through the built-in `ASSETS` binding. The optional `CONSULTATION_READINGS` KV binding supplies verified supplementary material.

For a single database, apply the SQL files in `migrations/` in numeric order. A dedicated login database needs `0001`, and a dedicated budget ledger needs `0002` through `0007`.

| Setting | Value |
| --- | --- |
| `CONSULTATION_ORIGIN` | The registered HTTPS website origin, without a trailing slash |
| `COREPASS_CLIENT_ID` and `COREPASS_AUDIENCE` | The personal-login client and its registered audience |
| `COREPASS_TOKEN_AUTH_METHOD` | `none` for a public client. Confidential clients default to `client_secret_basic`. Both use S256 PKCE. |
| `COREPASS_CLIENT_SECRET` | Pages secret for a confidential client. Leave unset for a public client. |
| `COREPASS_API_KEY` | Pages secret containing the API token shown when creating a key for this application. It authorizes the verified-fields lookup. |
| `CONSULTATION_AUTH_SECRET` | A Pages secret containing 32 random bytes encoded as unpadded base64url |
| `OPENAI_API_KEY` | A server-side project key for the organization receiving the confirmed allocation |

Verify the application domain and use the client type shown at registration in the [CorePass Dashboard](https://dashboard.corepass.net/). For a public client, the server sends the client ID and the PKCE verifier at code exchange. The authorization request sends `COREPASS_AUDIENCE`. The signed ID token must name `COREPASS_CLIENT_ID` as its sole audience (`aud`), either as a string or as a one-element array. If the token includes an authorized party (`azp`), it must also match `COREPASS_CLIENT_ID`.

Register `/api/consultation/callback` on the website origin as the OAuth redirect URI. The server requests the `openid` scope and uses the CoreID from the signed login token to check for a verified name, date of birth or document number on an ID card, passport, residence permit or driver license. CorePass returns the names of the fields and their verification status. After a successful verification, the site stores a keyed pseudonym in the session and records the Core ID in that account’s monthly usage row. Signing out revokes the session. [CorePass login](https://docs.corepass.net/corepass-connector/authentication/) · [Identity-document fields](https://docs.corepass.net/corepass-connector/kyc/fields/#identity-documents)

## Supply reading material

The site build produces `/{lang}/consultation-readings.json` from the same published report editions used for the reader pages, for `ja`, `en` and `de`. Deploy these JSON files together with the pages. The consultation function reads the file for the reader’s language from the current Pages deployment through `env.ASSETS`. Publishing a revised report updates the answer material with the same release.

The JSON is a public static asset. Include only material approved for the website. A report’s subject and period belong to that edition. A newly edited historical report still describes its original period. A general page has no selected article.

OpenAI first receives a catalog in the reader's language, the current page, the question and recent conversation. On a report page it also receives the outline and, when identifiable, the heading the reader was viewing. Cinnamon can ask which report the reader means before opening any report text. For a reading it can request the relevant passages, a whole report or multiple reports for comparison. The server supplies them from the edition loaded for that question. An optional request can also retrieve verified Core background from KV. Regenerating an answer loads the currently published edition again.

All model calls use `store: false`. Tool calls and results are held in memory while answering. The site keeps the visible chat in page memory. Reloading, navigating away or signing out clears it. [OpenAI API data controls](https://developers.openai.com/api/docs/guides/your-data)

## Set the consultation budget

The site shares one spending allowance across readers, up to USD 200 per period for answers, regenerated answers and dictation together. Before enabling it, check the actual grant amount, remaining free credit and expiry in the linked organization's **Billing → Credit grants**. Confirm the project key is valid for that organization, automatic recharge is off, and the model rates match the site's rate card. [Subscription API credit](https://help.openai.com/en/articles/20001626-api-credits-benefit-for-eligible-chatgpt-subscriptions) · [Model pricing](https://developers.openai.com/api/docs/pricing/)

OpenAI applies eligible free credit first. Once it expires or is exhausted, requests can use an existing purchased balance. On prepaid billing with automatic recharge off, OpenAI stops accepting requests when all usable credit is gone, subject to a processing delay. The site's allowance limits what the site reserves. OpenAI determines the actual credit available when it processes a request. [Prepaid billing](https://help.openai.com/en/articles/8264644-setting-up-and-managing-prepaid-api-billing)

### Register a single grant

Use a fixed grant for a one-time allocation or as the starting point for monthly renewal. Prepare a private UTF-8 JSON file outside the repository. These example values illustrate the format.

```json
{
  "startsAt": "2026-01-01T00:00:00Z",
  "expiresAt": "2026-02-01T00:00:00Z",
  "organizationId": "org-example",
  "projectId": "proj_example",
  "model": "gpt-6.2-sol",
  "verifiedFreeRemainingUsd": "163.74",
  "earmarkedElsewhereUsd": "8.25"
}
```

Generate the D1 statement locally. Omitting the output path prints it to standard output.

```sh
node scripts/prepare-consultation-grant.mjs ../private/grant.json ../private/grant.sql
```

The command subtracts earmarked funds from the verified remaining free amount, floors the result at zero, and caps it at USD 200 for the actual promotional period. The example allocates USD 155.49 (155,490,000 microdollars). Enter dollar amounts as decimal strings, with up to 18 decimal places. The command rounds down to whole microdollars after subtraction. Set `"voice": true` only after verifying the transcription rate below. Text and optional audio rate-card identifiers come from the service's own rate table.

### Share an existing allowance across environments

An existing preview ledger can continue serving requests while production joins its allowance. Apply migration `0007_consultation_shared_accounts.sql` to the ledger after `0006`. Deploy the updated Functions to preview, keeping its D1 binding and auth secret. Configure production with its own `CONSULTATION_DB` and bind `CONSULTATION_BUDGET_DB` to the existing ledger. Both project keys must work with the organization and project recorded on the grant. Read back the active ceiling, reserved amount and renewal rule on that ledger. Both environments now reserve against those same rows. Existing receipts, account months, CSV export access and renewal settings continue to apply. Register the grant and renewal rule once.

The application uses the budget binding only for grants, renewal settings, receipts and account months. Sessions, login replay records and logout use the environment's own login binding. D1 grants a binding access to the entire database, including any login tables already present in the preview ledger. If database-level isolation is required, use a dedicated ledger containing only the budget tables. For a live migration, reconcile a consistent copy of all four budget tables and their receipts' row IDs after outstanding reservations settle, and switch writers together before resuming new bookings.

For a new allocation, review the generated SQL and execute it once against the migrated budget ledger. Read back the stored dates, scope, rates, budget and reserved amount. A plain insert lets the database reject duplicate and overlapping periods, including concurrent attempts. If a retry reports an overlap, inspect the existing row before acting. The end time is exclusive. The database supports periods up to 31 days. Readers share the period allocation. Questions, regenerated answers and dictation have no per-person daily quota.

### Enable monthly renewal of the shared allowance

Opt in only if the operator accepts possible use of an existing purchased balance. While the subscription remains eligible, the organization stays linked and the benefit continues, OpenAI grants credit automatically on renewal. Unused promotional credit expires at the end of its billing cycle. Opening the next site allowance does not establish how much OpenAI actually granted.

For the fixed-grant example above, suppose the next subscription cycle begins at its expiry, February 1 at 00:00 UTC. After applying migration `0004_consultation_monthly_renewal.sql`, run this statement once in the intended environment:

```sql
INSERT INTO consultation_monthly_renewal
  (singleton, enabled, starts_at, anchor_at, template_grant_start, first_budget_microusd)
SELECT 1, 1, expires_at, expires_at, starts_at, NULL
FROM consultation_grants
WHERE starts_at = unixepoch('2026-01-01T00:00:00Z');
```

Read back the settings row. Its `starts_at` sets when renewal may begin. Use the subscription renewal timestamp for `anchor_at` when it is available. If Billing shows a date only, choose and record a UTC boundary for the site's shared spending allowance. This setting controls when that allowance renews. OpenAI applies its own credit expiry. Shorter months use their last day, then the schedule returns to its original day. For a partial first period, `first_budget_microusd` can lower its ceiling. With `NULL`, the template ceiling applies.

The existing grant runs until its expiry. The next availability check or request opens the current period using the template's ceiling (USD 155.49 in the example), organization, project, model and rate cards. Normal renewals require no operator registration. Review the settings if the billing schedule, benefit, project or prices change.

Set `enabled = 0` on the settings row to stop creating new periods. To stop an already open period, also set that period's `budget_microusd = 0`. With renewal unconfigured, a fixed grant ends at its recorded expiry.

### Reservations and adjustments

Each verified CorePass account also has a monthly allowance for questions, regenerated answers and dictation together. It renews at 00:00 UTC on the first day of every month, independently of the shared allowance's `anchor_at`. Apply migration `0005_consultation_account_monthly_limit.sql` before deploying the Functions. Account totals start with bookings made by the updated Functions. Existing receipts still count towards the shared allowance.

The site checks both allowances when reserving funds. Confirmed savings on an answer are credited back to the same account month and shared period in which it was booked. The keyed pseudonym changes every month and differs between environments. The ledger sums the monthly records for the same verified Core ID in the reservation transaction. Migration `0007` also enforces the combined ceiling when an earlier deployment writes a charge. Keep the database guard and the Functions' account ceiling aligned when changing the allowance, effective at the start of a UTC calendar month. Once a month has ended for more than two days, the next account booking removes its totals.

Each model call, including a call that selects reading material, first reserves its maximum charge in a single atomic D1 write. Concurrent requests share the same ceiling. A reservation belongs to the period in which the call starts, up to its exclusive end. GPT-6.2 Sol uses High reasoning and allows up to 32,768 tokens for reasoning and output per call. When OpenAI confirms usage, the site charges the applicable rate for each input and output category and returns the difference to both allowances. With the current explicit cache mode and no breakpoints, ordinary input uses the standard input rate. A lost response or unconfirmed usage retains the reservation. [Prompt caching and reported usage](https://developers.openai.com/api/docs/guides/prompt-caching)

To revise an active allocation, update only `budget_microusd` in its existing row, selected by `starts_at`. This field is a **total ceiling**. For example, with USD 12 already reserved and USD 50 verified for additional requests, set the total to 62,000,000 microdollars, subject to the period ceiling. When verifying additional funds, deduct outstanding commitments and provider charges that may still be missing from the displayed balance. If usage is changing during reconciliation, set the budget to zero to pause new reservations while checking those amounts. Keep the reservation rows and `reserved_microusd` intact, including when stopping the period early by setting its budget to zero.

## Export monthly usage privately

Apply `0006_consultation_account_core_id.sql` to the target D1 database before deploying the updated Functions. A verified sign-in creates a row for that UTC month, including for readers who spend nothing. Repeat sign-ins keep the same row and balance. Accounts that neither sign in nor use the service during a month are outside that month’s count. Older entries keep their amounts. Their Core ID is blank unless the account can be identified again in the same month.

Use an installation of Wrangler with read access to the budget ledger. The exporter combines both environments' usage for each verified Core ID. On the first day of each UTC month, once requests from the previous month have settled, export that month to an existing private directory outside Git and any published site:

```sh
node scripts/export-consultation-usage.mjs --database DATABASE_NAME --output-dir /absolute/private/directory --wrangler /path/to/wrangler/bin/wrangler.js
```

The CSV has one row per account with the UTC month, Core ID and USD amount booked against the account’s allowance. Unconfirmed requests retain their reservation. No conversation content is exported. A saved monthly file remains available after D1 removes its rows. Running the command again preserves the existing file. To see the current month in progress, pass `--month YYYY-MM` with the current UTC month. The resulting filename includes the snapshot time.

## Voice input and regeneration

Voice input is optional. To enable it for one grant, check that the linked organization and project can use `gpt-transcribe` at the global price of $0.0045 per minute and that the allocation covers its use. Set that grant's `audio_rate_card` to `gpt-transcribe-0.0045-per-minute`. Leaving it empty keeps the period text-only. Selecting **Done** sends the recording for transcription. At the 25 MB upload limit, about 13 minutes, the site finishes dictation automatically. **Cancel** discards the recording. OpenAI receives the audio and a language hint. The transcript is appended to the editable draft. The reader sends the question separately. The site keeps audio and transcripts in memory. [Transcription model and price](https://developers.openai.com/api/docs/models/gpt-transcribe) · [Speech-to-text API](https://developers.openai.com/api/docs/guides/speech-to-text)

The server checks the recording's format and duration from its mono, 16 kHz, 16-bit PCM samples. It reserves $0.0045 per started minute from the same allocation as answers. Sending a question, regenerating a reply and transcribing a recording each have their own request identifier. Redelivery of that operation uses the same identifier to prevent a second charge.
