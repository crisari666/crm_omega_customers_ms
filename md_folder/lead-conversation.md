# Lead conversation (AI WhatsApp qualifier)

Module: `src/lead-conversation/`. Scores Meta WhatsApp leads, saves answers, assigns a ventor once a call is scheduled.

> **V2 exists:** a conversational LLM flow (`flowVersion: 'v2'`, score 0-100) selected per Meta form via `flowStrategy: lead_conversation_v2`. See [lead-conversation-v2.md](lead-conversation-v2.md). **This document describes V1, which is unchanged**; sessions with `flowVersion` other than `v2` follow the flow below. V2 reuses the call-slot booking, outbound queue and send RPC described here.
>
> **Voice exists:** Meta form strategy `lead_conversation_voice` dials the lead first. If the call cannot continue (WhatsApp request, cannot talk, or retries exhausted), the session hands off to V2 WhatsApp. A live WhatsApp request sends the V2 flow when the last WhatsApp inbound is inside 24h, otherwise the welcome template. See [lead-conversation-voice.md](lead-conversation-voice.md).

## Flow
1. Meta → `omega_gateway` `POST /webhooks/lead_conversation` (no signature validation). The gateway emits `customers.lead_conversation.inbound.v1` on `crm.customers.whatsapp_integration`.
2. `LeadConversationInboundService`: parse → find/create customer (+ interestedProjects) → find/create session → dedupe by `wamid` → cancel reminder (+ cancel delayed meta-lead-form welcome by waId) → state machine (optimistic `version` lock, 3 retries) → side effects → dispatch outbound.

### Ceiba leadgen ↔ CTWA WhatsApp bridge
Many Instant Forms also fire Page `leadgen` on `POST /webhooks/ceiba` (Customer upsert + optional ventor assign) and then redirect the user into the leads WhatsApp line with a form dump. Those CTWA webhooks often omit `message.from` and only send `from_user_id` / `contacts.user_id` (`CO.…`) plus phone/email/name in the text body.

`parseMetaLeadMessages` resolves `waId` from `from`, else labeled phone in the body (`Phone number:` / `Teléfono:`), else digit `contacts[].wa_id`, else a synthetic key `meta:{from_user_id}` / `username:{handle}` when Meta only sends username + opaque `CO.…`. It also maps `whatsappUsername`, `metaWhatsappUserId`, form email/name, and `referral.ctwa_clid`, and flags `isInstantFormDump` when the body looks like a Meta Instant Form redirect. Opaque `CO.…` ids are **never** used as Graph `to`. Username-only messages are **ingested** (Customer + session + transcript) with `hasSendablePhone: false`; bot/admin Cloud API outbound and reminders stay suppressed until a digit phone is known. Admin leads inbox and lead-conversations search match `whatsappUsername` / `metaWhatsappUserId` and display `@username` when phone is synthetic.

Customer unify order: digit phone candidates → `metaWhatsappUserId` → `whatsappUsername` → email → create (synthetic `phone` = `meta:…` / `username:…` when no digits). Enrichment fills empty name/email/username/userId/`metaCtwaClid`, **upgrades** a synthetic phone once a sendable `waId` arrives for the same Meta user, and **never** clears `assignedTo` or overwrites a different real phone. On match, the newest `meta_lead_campaigns` row for that Customer is stamped with `whatsappUsername` / `metaWhatsappUserId`. Session stores username + Meta user id and rematches username-only rows to the digit `waId` when Meta later sends `from`.

#### Instant Form first message
When `isInstantFormDump` and the session is still `initial`, `InitialHandler` does **not** run fuzzy/LLM project detection on the dump (avoids matching noise from investment/city lines). Instead `LeadAdProjectResolverService` resolves a RAG project from the customer's newest `meta_lead_campaigns.graphCampaignId` → `meta_lead_ad_campaigns` registry by **campaignId** (or `resolvedProjectId` / latest `interestedProjects`). If found → `buildProjectIntro` (plan + lots). Else → `ask_project`. Always sets `identityBootstrappedFromForm: true`.
3. Outbound goes through the BullMQ queue `lead-conversation-outbound`, one chained job per message with `delayMs` (plan +3s, lots +4s). Each job calls RPC `lead_conversation.send.v1` on `ws_ms_queue` (whatsapp_cloud_ms leads line). The last message of a question arms the reminder.
4. Reminder: queue `lead-conversation-reminder`, jobId `reminder-{sessionId}`, `LEAD_CONVERSATION_REMINDER_MS` (1h). Sí → resume `stepBeforeReminder`. No → `disqualified`, score 1, priority 1.

## Steps (`handlers/`, Strategy by `step`)
`initial` → (project detected ? intro + plan + lot ranges : `ask_project` list + "Me interesan todos")
`ask_project` → `ask_lot_range` | (todos) `ask_schedule`
`ask_lot_range` (+1) → `ask_payment` (+2) → `ask_schedule` (period buttons) → `ask_call_slot` (list of free 30-min slots, +3 on booking) → `scheduled` (friendlier confirmation naming the advisor + Meta contacts card with `phone`/`phoneJob`/Twilio User `voipPhone` on the leads line when available; ventor assignment)
Invalid reply: retry up to `MAX_QUESTION_RETRIES=2`, then `abandoned`. Retries in `ask_call_slot` recompose the slot list.

## Call slots (`lead-call-slot.service.ts`)
- Periods (America/Bogota, fixed UTC-5): morning 9–12, afternoon 14–17, night 18–21. Reply ids `slot:morning|afternoon|night`.
- Slot = 30 min, start ≥ now + 30 min, within `LEAD_CALL_SLOT_LOOKAHEAD_DAYS` (default 7). Up to 10 next free slots of the chosen period are sent as a list (row id `callslot:<ISO>`; text reply by row number also works). No Sundays. A closed window or Bogota time ≥ 21:00 rolls to the next open day.
- Pool (unassigned leads): office_back users with `assignAdvanceLeads=true` + `enable=true` (`GET {officeBackInternal.baseUrl}/internal/ventors/advance-leads-candidates`, header `X-Internal-Key`). A slot is free when ≥1 pool user has no overlapping pending event.
- Already assigned (`customer.assignedTo` set, e.g. Meta `immediate_assign`): slot list and booking use **only that ventor's** calendar — no least-loaded pool fallback. If they are busy → `{ booked: false }` → "slot taken" / refresh. Confirmation name + `contacts` vCard always resolve from `assignedTo` (advance-leads pool, else physical candidates via `executeFindVentorById`).
- Unassigned booking: least-loaded free advance-leads user → `ventor_schedule_events` `{eventType:'call', source:'lead_conversation', leadConversationSessionId}`. Idempotent per session (re-booking cancels the previous pending call). On book success, `resolveCanonicalCustomerForSchedule` re-matches by CO phone variants (prefer MetaLeadCampaign) and remaps session + event `customerId` when a better Customer exists. Customer `assignedTo` is set only when still empty — Meta registry `immediate_assign` leads keep their Ceiba ventor (campaign `flowStrategy` stamped at ingest; bot logs a warn and skips reassignment). Admin reassign/reschedule uses `overwrite: true`. Manual override: referrals-boost schedule card **Relacionar cliente** → `PATCH /ventor-schedule/:id/customer` `{customerId}` (call events only; updates session + assigns owner). Confirmation outbound: text with advisor name, then optional `contacts` vCard (`phone`→CELL, `phoneJob`→WORK, Twilio User DID `voipPhone`→MAIN) via `lead_conversation.send.v1`. Voice bookings send the same confirmation (inside the 24h window) or the form's `voiceBookingTemplate` (outside it) — see `lead-conversation-voice.md`.

- Race guard: unique partial index `uniq_pending_call_slot` `{userId, scheduledAt, eventType}` for pending calls; duplicate key → next free user (unassigned only); all taken → "slot taken" notice + fresh list. No slots in the period → back to `ask_schedule` with `noCallSlots`.
- answers: `horarioLlamada` (period), `fechaLlamada` (ISO slot start). Metadata `scheduledCallAt`.

Project detection: fuzzy match against cached omega_rag titles (`GET {RAG_URL}/rag/projects?enable=true` plus optional `&distribution=` from `RAG_PROJECTS_DISTRIBUTION`=`external`|`internal`; GTower uses `external` so only CRM-marked partner projects are offered), 10-minute TTL, then OpenAI fallback (`LEAD_CONVERSATION_LLM_MODEL`).
Options: buttons when ≤3, list otherwise. Replies match by reply id, then title, number or keyword.

## Persistence
- `lead_conversation_sessions` (unique `waId + phoneNumberId`): step, status, answers `{rangoLote, formaPago, horarioLlamada, fechaLlamada}`, score, priority, scoreHistory, pendingOptions, assignedVentorId, optional `whatsappUsername` / `metaWhatsappUserId`.
- Customer optional identity: `whatsappUsername`, `metaWhatsappUserId` (sparse unique), plus existing `metaCtwaClid`.
- `lead_conversation_messages` (unique partial `wamid`): transcript.
- `customer_metadata` (merged): `projectId`, `lotRange`, `paymentMethod` (financing/cash), `preferredCallTime` (morning/afternoon/night; legacy noon/evening), `scheduledCallAt`. The score stays on the session.

Priority: score ≥5 → 3, ≥2 → 2, else 1. `MAX_SCORE=6`.

## REST (`token` JWT)
- `GET /customer/:customerId/lead-conversation` returns a summary: score, priority, status, step, project, items[{key,label,value}].
- `GET /customer/:customerId/lead-conversation/messages?limit&before` returns `{items, nextBefore}` (oldest → newest).
- `GET /customer/lead-conversation/test` is the smoke test.

## Admin REST (`token` JWT, `/admin/customer` prefix)
`/sessions` segment avoids clash with `GET admin/customer/:customerId`.
- `GET /admin/customer/lead-conversations/sessions?status&step&search&page(0-based)&limit` → `{items[{sessionId, customerId, customerName, phone, projectTitle, isAllProjects, step, status, score, maxScore, priority, lastInboundAt, startedAt}], total, page, limit}`. `search` = waId / profileName / projectTitle.
- `GET .../sessions/stats?from&to` (ISO / `YYYY-MM-DD`, inclusive UTC days on `createdAt`) → `{total, byStep[{key,count}], byTemperature[{key,count}]}`. Missing temperature → key `unset`.
- `GET .../sessions/:sessionId/messages?limit&before` → transcript page.
- `DELETE .../sessions/:sessionId` → cancel reminder, delete session + messages, clear campaign `qualificationOutboundSentAt` / `qualificationWhatsappMessageId` / `qualificationOutboundError`. Next inbound starts fresh. Queued outbound jobs of a deleted session are dropped by the processor.
- `POST .../sessions/:sessionId/restart` → cancel reminder, reset answers/score/project, clear the same campaign welcome-sent fields. If lead assistant **enabled** (or session already V2): convert/reset to clean V2, send nothing → `{restarted, sent:false, reason:'v2_waits_for_customer'}`. If assistant **disabled**: V1 path — if `lastInboundAt` < 24h: step `ask_project` + welcome list → `{sent:true}`; else step `initial` → `{sent:false, reason:'outside_customer_service_window'}`.

UI: crm_lots_agents `/dashboard/lead-conversations` (`src/features/lead-conversations/`, menu "Conversaciones IA leads", crmAdminOnly): list + date-range charts (bar by step, pie by temperature). Leads inbox `/dashboard/leads` can change `customer.assignedTo` from the Asesor column via `PATCH admin/customer/:id/assignee` (pending call is not moved).

### Lead calls agenda (`lead-call-schedule-admin.controller.ts`)
Prefix `/admin/customer/lead-calls/agenda` (`/agenda` avoids the `:customerId` clash).
- `GET ?from&to(YYYY-MM-DD Bogota, ≤31 days)&userId&status` → `[{eventId, scheduledAt, status, source, userId, ventorName, customerId, customerName, phone, sessionId?, score?, maxScore, priority?, projectTitle?, note?}]` (all `eventType:'call'`). `ventorName` is resolved from office_back `POST internal/users/by-ids` by event `userId` (any existing user, including Meta/physical assignees outside the advance pool). Missing users leave `ventorName` empty.
- `GET /ventors` → `[{id, name}]` (assignAdvanceLeads pool; reassignment picker only).
- `PATCH /:eventId/reassign` `{userId?}` → pending only; target must be in the pool and free at that slot (omit = least-loaded free user); 409 otherwise. Moves customer `assignedTo` + session `assignedVentorId`.
- `PATCH /:eventId/reschedule` `{date:YYYY-MM-DD, time:HH:mm, userId?}` → Bogota wall → true UTC; valid 30-min call windows only (no Sundays). Keeps current ventor if free; else `userId` or least-loaded. Syncs session `answers.fechaLlamada` / `horarioLlamada`.
- `PATCH /:eventId/status` `{status: done|cancelled}`.

UI: crm_lots_agents `/dashboard/lead-call-schedule` (`src/features/lead-call-schedule/`, menu "Agenda llamadas leads", crmAdminOnly): week grid by period × 30-min rows (mobile: day list), drawer with reschedule / reassign / done / cancel. Toggle "Asignar Leads Calificados" in handle-user (`PUT users/set-user-assign-advance-leads/:userId` on office_back).

## Notes
- Empty omega_rag catalog is not cached; `ask_project` retries recompose the list (never replay a stale snapshot). `lastQuestion` stores only the interactive question.
- Plan image needs `RAG_PUBLIC_URL` reachable by Meta and a JPEG/PNG file (Meta rejects `.webp` images). If `RAG_PUBLIC_URL` is unset, every project gets the mock plan `https://back.laceiba.group/rag/uploads//projects/plane_riviera_beach_house_cartagena.pdf`, sent as a document.

UI: referrals-boost `ClientDetail` meta tab shows `client-detail-lead-qualification-section.tsx` and `lead-conversation-chat-sheet.tsx`.

## Env
customers-ms: `REDIS_URL`, `RAG_URL`, `RAG_PUBLIC_URL`, `DEEPSEEK_API_KEY`, `LEAD_CONVERSATION_LLM_MODEL` (default `deepseek-chat`), `LEAD_CONVERSATION_BRAND`, `LEAD_CONVERSATION_LOCATION`, `LEAD_CONVERSATION_REMINDER_MS`, `LEAD_CONVERSATION_ACTOR_ID`, `LEAD_CALL_SLOT_LOOKAHEAD_DAYS`, office_back internal base URL + API key (`officeBackInternal`).
office_back: user field `assignAdvanceLeads` ("Asignar Leads Calificados").
whatsapp_cloud_ms: `WHATSAPP_CLOUD_LEADS_PHONE_NUMBER_ID`, `WHATSAPP_CLOUD_LEADS_ACCESS_TOKEN`.

Templates: `templates/lead-conversation.templates.ts`. Tests: `lead-conversation-flow.spec.ts`, `lead-scoring.service.spec.ts`, `lead-call-slot.service.spec.ts`, `lead-call-schedule-admin.service.spec.ts`, `lead-customer.service.spec.ts`, `handlers/initial.handler.spec.ts`, `utils/parse-meta-lead-messages.util.spec.ts`, `utils/extract-form-fields-from-lead-text.util.spec.ts`, `utils/matchers.util.spec.ts`.
