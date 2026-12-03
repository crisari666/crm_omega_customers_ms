# Meta Conversions API — CRM funnel events

## Triggers

| Event | When it fires |
|---|---|
| `Lead` / `Contact` / `Schedule` | `CustomerService.setCustomerStep` moves the customer onto a catalog step with matching `metaCapiEvent` (must be set in Steps V2) |
| `Purchase` | After successful `createDownPaymentWithFiles` (referrals-boost / admin payment upload). Value = omega_rag project `priceSell` (or matching lot option `price`), currency `COP`. Not fired on later fee/abono adds. |

`Purchase` mapped on a step is catalog association only — step change never sends Purchase (avoids double-counting with payment upload).

Fire-and-forget; step/payment updates never fail on Meta errors. Full request/response payload dumps are logged only when `IS_PROD` is not `true`; in production only endpoint + HTTP status are logged.

## Step catalog mapping

Admin UI: crm_lots_agents `/dashboard/steps-v2` — each step may set `metaCapiEvent` to `Lead` | `Contact` | `Schedule` | `Purchase` | none. At most one catalog step may own each event name.

## Env

| Var | Default | Notes |
|---|---|---|
| `META_CAPI_ACCESS_TOKEN` | _(empty)_ | Required to send; skipped if missing |
| `META_CAPI_PIXEL_ID` | `7399429630115923` | Meta Pixel id (`{PIXEL_ID}` in Graph `/events`). Falls back to legacy `META_CAPI_DATASET_ID` if unset |
| `META_CAPI_API_VERSION` | `v26.0` | Graph version |
| `META_CAPI_LEAD_EVENT_SOURCE` | `Omega CRM` | `custom_data.lead_event_source` for Lead |
| `META_CAPI_DEFAULT_CURRENCY` | `COP` | Purchase `custom_data.currency` |
| `META_CAPI_EVENT_SOURCE_URL` | _(empty)_ | Optional `event_source_url` |
| `META_CAPI_ENABLED` | `true` | Set `false` to disable |
| `IS_PROD` | `false` | When not `true`, logs full Meta request/response payloads |
| `RAG_URL` | — | Used to resolve project `priceSell` for Purchase |

Endpoint: `POST https://graph.facebook.com/{API_VERSION}/{PIXEL_ID}/events?access_token={TOKEN}`

## Customer fields stored

| Field | Source |
|---|---|
| `metaCtwaClid` | WhatsApp inbound `referral.ctwa_clid` |
| `metaFbclid` | Lead form mapped field `fbclid` / `click_id` / `fbc` (optional) |
| `metaLeadgenId` | Meta Lead Ads `leadgen_id` on ingest link |

## Payload notes

- `action_source`: `system_generated`
- `event_id`: `crm:{Event}:{customerId}:{stepId|downPaymentId}`
- `custom_data.event_source`: `crm`
- `user_data`: hashed `em`/`ph`/`fn`/`ln`/`external_id`; `lead_id` when numeric 15–17 digit leadgen id
- **Click IDs optional:** include `ctwa_clid` / `fbc` only when stored; omit otherwise — still send the event
- **Purchase:** requires positive project value; skipped (logged) when RAG has no price
