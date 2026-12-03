# Community consultation

The header opens a consultation alongside the current page. The reports, PDFs and images are static. Pages Functions handle requests under `/api/consultation/` only. A static build can display the panel even when the service is unavailable.

## Configure a Pages environment

Bind a D1 database as `CONSULTATION_DB` and a KV namespace as `CONSULTATION_READINGS`. Apply the SQL files in `migrations/` to that environment's D1 database in numeric order. Preview and production use separate bindings, OAuth clients and credentials.

| Setting | Value |
| --- | --- |
| `CONSULTATION_ORIGIN` | The registered HTTPS website origin, without a trailing slash |
| `COREPASS_CLIENT_ID` and `COREPASS_AUDIENCE` | The personal-login client and its registered audience |
| `COREPASS_CLIENT_SECRET` and `COREPASS_API_KEY` | Pages secrets for code exchange and the verified-fields lookup |
| `CONSULTATION_AUTH_SECRET` | A Pages secret containing 32 random bytes encoded as unpadded base64url |
| `OPENAI_API_KEY` | A server-side project key for the organization receiving the confirmed allocation |

Register `/api/consultation/callback` on the website origin as the OAuth redirect URI. The server requests the `openid` scope and uses the CoreID from the signed login token to ask CorePass whether a supported document number has been verified. The lookup returns field names and verification status. The server processes the CoreID in memory and stores a keyed pseudonym for the session and usage limit. Signing out revokes that session. [CorePass login](https://docs.corepass.net/corepass-connector/authentication/) · [Verified fields](https://docs.corepass.net/corepass-connector/kyc/api/#check-which-fields-are-verified)

## Supply reading material

Provide an approved JSON document in KV for each language, under `xcb:v1:ja`, `xcb:v1:en` and `xcb:v1:de`. Each document contains `version` (1), `subject` (`xcb`), `locale`, and the following fields.

- `pages` maps localized paths without a trailing slash to the selected article's `title`, `period` and `reading`. Use `null` for a general page where no article is selected.
- `cycles` contains `startsAt`, `endsAt` and `reading` for each prepared cycle. Use UTC timestamps. The end is exclusive. Exactly one cycle must cover the time of a question.
- `officialSources` provides the `title`, `url`, `asOf` date and supported `statement` for each Core Blockchain source.
- Optional `readingApproach` describes the approved interpretation method. Keep it within 4 KiB. The combined context and instructions must fit within 32 KiB per request.

Keep these documents outside the static output and source repository. The server sends the selected context, question and recent conversation to OpenAI for answering, using `store: false`. The site keeps chat text in page memory. Reloading, navigating away or signing out clears it. [OpenAI API data controls](https://developers.openai.com/api/docs/guides/your-data)

## Allocate a billing period

Check the linked organization's actual remaining promotional credit and expiry before allocating a period. Use a project and organization whose available credit is reserved for this service. Keep purchased credit and automatic recharge out of the funding path. Other applications sharing the organization can consume its balance independently. [Subscription API credit](https://developers.openai.com/api/docs/guides/chatgpt-api-credits) · [OpenAI spend limits](https://developers.openai.com/api/docs/guides/spend-limits)

Register one `consultation_grants` row for the verified billing period. `starts_at` and `expires_at` are UTC Unix seconds. `budget_microusd` is the portion available to this service in millionths of a US dollar, up to 200,000,000 for a period. Set `organization_id`, `project_id`, `model` and the matching `rate_card` from `functions/_shared/consultation-budget.js`. Confirm current provider prices when funding the period. `daily_limit` defaults to three questions per participant per UTC day. The operator can adjust it within the same overall allocation. A fresh database has no allocation and the service does not renew one automatically.

A single D1 write reserves the maximum charge before each provider call. The reservation stays in the ledger if the response is lost. The last five minutes of a grant are closed to new questions. To stop an active period early, reduce its budget to zero while leaving its reservations intact. [Model pricing](https://developers.openai.com/api/docs/pricing/)

## Voice input and regeneration

Voice input is optional. To enable it for one grant, check that the linked organization and project can use `gpt-transcribe` at the global price of $0.0045 per minute and that the allocation covers its use. Set that grant's `audio_rate_card` to `gpt-transcribe-0.0045-per-minute`. Leaving it empty keeps the period text-only. Selecting **Stop and transcribe** sends the recording. At the 60-second limit, recording stops locally and the reader can choose to transcribe or discard it. OpenAI receives the audio and a language hint and returns a draft the reader can edit before submitting. The site keeps audio and transcripts in memory. [Transcription model and price](https://developers.openai.com/api/docs/models/gpt-transcribe) · [Speech-to-text API](https://developers.openai.com/api/docs/guides/speech-to-text)

The server checks that each recording is a single PCM audio track at 16 kHz, 16 bits per sample and at most 60 seconds. A voice request reserves a full minute (4,500 microdollars) from the same period allocation as answers. Each participant can make up to `daily_limit` transcriptions and `daily_limit` answer requests per UTC day. Regenerating an answer uses one answer request. Repeated delivery of the same recording or regeneration action during a session cannot reserve a second charge.
