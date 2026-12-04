# Community consultation

The header opens a consultation alongside the current page. The reports, PDFs and images are static. Pages Functions handle requests under `/api/consultation/` only. A static build can display the panel even when the service is unavailable.

## Configure a Pages environment

Bind a D1 database as `CONSULTATION_DB` and a KV namespace as `CONSULTATION_READINGS`. Apply the SQL files in `migrations/` to that environment's D1 database in numeric order. Preview and production use separate bindings, OAuth clients and credentials.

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

Provide an approved JSON document in KV for each language, under `xcb:v1:ja`, `xcb:v1:en` and `xcb:v1:de`. Each document contains `version` (1), `subject` (`xcb`), `locale`, and the following fields.

- `pages` maps localized paths without a trailing slash to the selected article's `title`, `period` and `reading`. Use `null` for a general page where no article is selected.
- `cycles` contains `startsAt`, `endsAt` and `reading` for each prepared cycle. Use non-overlapping UTC periods with an exclusive end. When no cycle covers the time of a question, the consultation uses the earliest upcoming cycle and identifies its dates as future. If all cycles have ended or the list is empty, the reading is unavailable.
- `officialSources` provides the `title`, `url`, `asOf` date and supported `statement` for each Core Blockchain source.
- Optional `readingApproach` describes the approved interpretation method. Keep it within 4 KiB. The combined context and instructions must fit within 32 KiB per request.

Keep these documents outside the static output and source repository. The server sends the selected context, question and recent conversation to OpenAI for answering, using `store: false`. The site keeps chat text in page memory. Reloading, navigating away or signing out clears it. [OpenAI API data controls](https://developers.openai.com/api/docs/guides/your-data)

## Allocate a billing period

Verify the linked organization's eligible free promotional credit, remaining amount, and actual period start and expiry. Use only the unspent free portion. Exclude purchased balances and automatic recharge. Identify funds committed to other uses and confirm the selected model's current pricing. Each new period needs its own verification and registration. [Subscription API credit](https://developers.openai.com/api/docs/guides/chatgpt-api-credits) · [OpenAI spend limits](https://developers.openai.com/api/docs/guides/spend-limits) · [Model pricing](https://developers.openai.com/api/docs/pricing/)

Prepare a private UTF-8 JSON file outside the repository. These example values illustrate the format.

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

Each provider call reserves its maximum charge in D1 first. Answers on GPT-6.2 Sol use High reasoning and allow up to 32,768 tokens for reasoning and the reply together. When OpenAI confirms the model, service tier and token counts, the site releases the unused reservation at the applicable upper-bound token rates. A lost or unconfirmed response retains the full reservation. New requests close five minutes before expiry.

To revise an active allocation, update only `budget_microusd` in its existing row, selected by `starts_at`. This field is a **total ceiling**. For example, with USD 12 already reserved and USD 50 verified for additional requests, set the total to 62,000,000 microdollars, subject to the period ceiling and this environment's share. When verifying additional funds, deduct outstanding commitments and provider charges that may still be missing from the displayed balance. If usage is changing during reconciliation, set the budget to zero to pause new reservations while checking those amounts. Keep the reservation rows and `reserved_microusd` intact, including when stopping the period early by setting its budget to zero.

## Voice input and regeneration

Voice input is optional. To enable it for one grant, check that the linked organization and project can use `gpt-transcribe` at the global price of $0.0045 per minute and that the allocation covers its use. Set that grant's `audio_rate_card` to `gpt-transcribe-0.0045-per-minute`. Leaving it empty keeps the period text-only. Selecting **Done** sends the recording for transcription. At the 25 MB upload limit, about 13 minutes, the site finishes dictation automatically. **Cancel** discards the recording. OpenAI receives the audio and a language hint. The transcript is appended to the editable draft. The reader sends the question separately. The site keeps audio and transcripts in memory. [Transcription model and price](https://developers.openai.com/api/docs/models/gpt-transcribe) · [Speech-to-text API](https://developers.openai.com/api/docs/guides/speech-to-text)

The server checks the recording's format and duration from its mono, 16 kHz, 16-bit PCM samples. It reserves $0.0045 per started minute from the same allocation as answers. Sending a question, regenerating a reply and transcribing a recording each have their own request identifier. Redelivery of that operation uses the same identifier to prevent a second charge.
