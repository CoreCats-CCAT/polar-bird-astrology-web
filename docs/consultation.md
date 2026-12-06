# Community consultation

The header opens a consultation alongside the current page. The reports, PDFs and images are static. Pages Functions handle requests under `/api/consultation/` only. A static build can display the panel even when the service is unavailable.

## Configure a Pages environment

Bind a D1 database as `CONSULTATION_DB`. Pages Functions read the published reports through the built-in `ASSETS` binding. The `CONSULTATION_READINGS` KV binding is optional and supplies verified supplementary material. Apply the SQL files in `migrations/` to that environment's D1 database in numeric order. Preview and production use separate bindings, OAuth clients and credentials.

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

Register `/api/consultation/callback` on the website origin as the OAuth redirect URI. The server requests the `openid` scope and uses the CoreID from the signed login token to check for a verified name, date of birth or document number on an ID card, passport, residence permit or driver license. CorePass returns the names of the fields and their verification status. The server processes the CoreID in memory and stores a keyed pseudonym for the session and usage limit. Signing out revokes that session. [CorePass login](https://docs.corepass.net/corepass-connector/authentication/) · [Identity-document fields](https://docs.corepass.net/corepass-connector/kyc/fields/#identity-documents)

## Supply reading material

The site build produces `/{lang}/consultation-readings.json` from the same published report editions used for the reader pages, for `ja`, `en` and `de`. Deploy these JSON files together with the pages. The consultation function reads the file for the reader’s language from the current Pages deployment through `env.ASSETS`. Publishing a revised report updates the answer material with the same release.

The JSON is a public static asset. Include only material approved for the website. A report’s subject and period belong to that edition. A newly edited historical report still describes its original period. A general page has no selected article.

Keep optional, verified supplementary material in KV. For example, a dated official source can support a factual statement about Core Blockchain. The published report text comes from the static asset even when KV is available. The server sends the selected material, question and recent conversation to OpenAI for answering, using `store: false`. The site keeps chat text in page memory. Reloading, navigating away or signing out clears it. [OpenAI API data controls](https://developers.openai.com/api/docs/guides/your-data)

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

When staging and production draw from the same organization, divide the USD 200 period ceiling between them using `allocationCapUsd` in each environment's input. Also assign distinct shares of the verified remaining balance. Include the other environment's outstanding share in `earmarkedElsewhereUsd`, along with outside commitments. For example, with USD 90 free after outside commitments, reserving USD 10 for staging leaves at most USD 80 for production. Separate D1 databases cannot enforce a shared ceiling.

Review the generated SQL and execute it once against the intended environment's migrated D1 database. Read back the stored dates, scope, rates, budget and reserved amount. A plain insert lets the database reject duplicate and overlapping periods, including concurrent attempts. If a retry reports an overlap, inspect the existing row before acting. The end time is exclusive. The database supports periods up to 31 days. Readers share the period allocation. Questions, regenerated answers and dictation have no per-person daily quota.

### Enable monthly renewal

Opt in only if the operator accepts possible use of an existing purchased balance. While the subscription remains eligible, the organization stays linked and the benefit continues, OpenAI grants credit automatically on renewal. Unused promotional credit expires at the end of its billing cycle. Opening the next site allowance does not establish how much OpenAI actually granted.

For the fixed-grant example above, suppose the next subscription cycle begins at its expiry, February 1 at 00:00 UTC. After applying migration `0004_consultation_monthly_renewal.sql`, run this statement once in the intended environment:

```sql
INSERT INTO consultation_monthly_renewal
  (singleton, enabled, starts_at, anchor_at, template_grant_start, first_budget_microusd)
SELECT 1, 1, expires_at, expires_at, starts_at, NULL
FROM consultation_grants
WHERE starts_at = unixepoch('2026-01-01T00:00:00Z');
```

Read back the settings row. Its `starts_at` sets when renewal may begin. Use the subscription renewal timestamp for `anchor_at` when it is available. If Billing shows a date only, choose and record a UTC boundary for the site's monthly spending counter. That boundary resets the local allowance and keeps the service open across periods. OpenAI applies its own credit expiry. Shorter months use their last day, then the schedule returns to its original day. For a partial first period, `first_budget_microusd` can lower its ceiling. With `NULL`, the template ceiling applies.

The existing grant runs until its expiry. The next availability check or request opens the current period using the template's ceiling (USD 155.49 in the example), organization, project, model and rate cards. Normal renewals require no operator registration. Review the settings if the billing schedule, benefit, project or prices change. Keep any staging and production allowances within their agreed shares.

Set `enabled = 0` on the settings row to stop creating new periods. To stop an already open period, also set that period's `budget_microusd = 0`. With renewal unconfigured, a fixed grant ends at its recorded expiry.

### Reservations and adjustments

Each verified CorePass account also has a monthly allowance for questions, regenerated answers and dictation together. It renews at midnight in Japan on the first day of the month, independently of the shared allowance. Apply migration `0005_consultation_account_monthly_limit.sql` before deploying the Functions. Account totals start with bookings made by the updated Functions. Existing receipts still count towards the shared allowance.

The site checks both allowances when reserving funds. Confirmed savings on an answer are credited back to the same account month and shared period in which it was booked. The account identifier used for the monthly total changes every month. Once a month has ended for more than two days, the next account booking removes its totals. Keep future changes to the account ceiling effective from the start of a Japanese calendar month.

Each provider call first reserves its maximum charge in a single atomic D1 write against the current allowance. Concurrent requests share the same ceiling. New reservations can use the period up to its exclusive end, including the final five minutes. A request dispatched against a monthly allowance stays charged to that period across renewal. Answers on GPT-6.2 Sol use High reasoning and allow up to 32,768 tokens for reasoning and the reply together. When OpenAI confirms the model, service tier and token counts, the site releases the unused reservation at the applicable upper-bound token rates. A lost or unconfirmed response retains the full reservation.

To revise an active allocation, update only `budget_microusd` in its existing row, selected by `starts_at`. This field is a **total ceiling**. For example, with USD 12 already reserved and USD 50 verified for additional requests, set the total to 62,000,000 microdollars, subject to the period ceiling and this environment's share. When verifying additional funds, deduct outstanding commitments and provider charges that may still be missing from the displayed balance. If usage is changing during reconciliation, set the budget to zero to pause new reservations while checking those amounts. Keep the reservation rows and `reserved_microusd` intact, including when stopping the period early by setting its budget to zero.

## Voice input and regeneration

Voice input is optional. To enable it for one grant, check that the linked organization and project can use `gpt-transcribe` at the global price of $0.0045 per minute and that the allocation covers its use. Set that grant's `audio_rate_card` to `gpt-transcribe-0.0045-per-minute`. Leaving it empty keeps the period text-only. Selecting **Done** sends the recording for transcription. At the 25 MB upload limit, about 13 minutes, the site finishes dictation automatically. **Cancel** discards the recording. OpenAI receives the audio and a language hint. The transcript is appended to the editable draft. The reader sends the question separately. The site keeps audio and transcripts in memory. [Transcription model and price](https://developers.openai.com/api/docs/models/gpt-transcribe) · [Speech-to-text API](https://developers.openai.com/api/docs/guides/speech-to-text)

The server checks the recording's format and duration from its mono, 16 kHz, 16-bit PCM samples. It reserves $0.0045 per started minute from the same allocation as answers. Sending a question, regenerating a reply and transcribing a recording each have their own request identifier. Redelivery of that operation uses the same identifier to prevent a second charge.
