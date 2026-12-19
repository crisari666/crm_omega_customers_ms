# Lead conversation voice (`lead_conversation_voice`)

Voice-only Meta form strategy: after ingest, dial the lead with `crm_voice_agent` (Twilio `voice_agent` pool via office_back). Warm Spanish script as Verónica assumes Meta-form interest, qualifies build/invest + payment, then customer-led scheduling (period → day → preferred clock time → closest free slot). No WhatsApp welcome/qualification; no financed lot-picker on voice.

## Flow

1. Meta leadgen → `CustomerMetaLeadgenService` stamps `flowStrategy: lead_conversation_voice`.
2. `LeadVoiceSessionService` upserts session `flowVersion: voice`, step `voice_conversation`, project from ad-campaign registry when present.
3. BullMQ `lead-voice-outbound` delayed by `meta_lead_form_settings.outboundDelayMinutes`.
4. Job builds Spanish prompt (no flat slot dump) → `POST office_back/internal/voice/start-outbound-call` (`flowId: lead-voice:{sessionId}`).
5. office_back leases Twilio VoiceAgent number (`VOICE_WEBSOCKET_URL`) → `ms_voice_agent` `call.trigger_request` with `leadVoice: true` + `voiceAgentPrompt`.
6. Voice agent tools (RMQ RPC on customers integration queue, sync during the call):
   - `setBuyerMotivation` → `customers.lead_voice.set_motivation.v1` (`leadProfile.motivation` build|invest)
   - `setPaymentMethod` → `customers.lead_voice.set_payment_method.v1` (`leadProfile.paymentMethod` financed|cash)
   - `listAdvisorSlots` → `customers.lead_voice.list_slots.v1` (period + today|tomorrow|another_day + optional `preferredTime`; optional YYYY-MM-DD). Returns at most **2** speakable labels; closest match when preferredTime set. Empty target day falls back to next free starts in that period.
   - `bookAdvisorSlot` → `customers.lead_voice.book.v1`
   - `declineInterest` → `customers.lead_voice.decline.v1`
   - `continueOnWhatsapp` → `customers.lead_voice.continue_whatsapp.v1` (lead asks for WhatsApp, cannot talk, or cannot follow the call)
7. Outcomes + transcript: voice → office_back → `customers.lead_voice.event.v1` → messages + `customer_call_logs`.

## Script order

Warm, one beat at a time. Lead-voice speak speed `1.0`. Think model override: OpenAI **`gpt-4o-mini`** `temperature: 0.5` (recruiting keeps `config_lotes.json` think-fast). Lead-voice is half-duplex: while Verónica is speaking, caller audio is replaced with mulaw silence and `UserStartedSpeaking` does not clear Twilio playback, so the utterance finishes. Listening resumes on `AgentAudioDone` (or an 8s fallback if that event never arrives). After a lead-voice farewell (`continueOnWhatsapp`, `bookAdvisorSlot`, `declineInterest`), hangup waits for Twilio `mark` `farewell-done` so buffered goodbye audio finishes playing (8s fallback if the mark never returns). Hold/WhatsApp filler is not treated as a farewell. Recruiting keeps barge-in.

1. Greet as **Verónica, asistente comercial**. Mirror *hola/buenas noches*; *“Muy bien, gracias”* only for *¿cómo estás?*. Then Meta interest / project name (quotes stripped for TTS; never “¿sigues interesado?”).
2. **First decision:** agendar llamada de 15 min con asesor **o** más información del proyecto.
3. **Agendar:** skip motive/payment; go straight to booking (franja → today probe → day → hour → confirm → book).
4. **Más información:** short overview (no invent prices) → build/invest → payment (+ financed line) → **offer to schedule** → same booking path.
5. Booking: franja → silent today probe (`todayAvailable` only; **empty slots**, never read times to the lead) → ask preferred hour → confirm **one** time (never “¿A las X o a las Y?”) → `bookAdvisorSlot` → full success line (advisor name + farewell; do not truncate). Confirm list persists `voicePendingBookAt`; book prefers that ISO over an invented LLM date.
6. **WhatsApp instead of a bad call:** if the lead asks for the info on WhatsApp, cannot talk, or cannot hear, Verónica agrees and calls `continueOnWhatsapp`. She never says WhatsApp is impossible. While the send runs, `crm_voice_agent` injects `Dame un momento mientras te la envío inmediatamente.` The tool converts the session to V2, then checks the last WhatsApp inbound (`session.lastInboundAt` or the latest WhatsApp message time; call `voice_transcript` lines are ignored). If that inbound is inside Meta's 24h window, it runs a V2 turn on that last message and sends the V2 flow as free-form. If there is no WhatsApp inbound, or the last one is older than 24h, it **sends the `welcomeTemplate` immediately** (`forceSend`, no `outboundDelayMinutes`), even if that campaign welcome was already sent. Only after that send succeeds (first V2 `wamid`, or the template `wamid`) does she tell the lead the information was already sent (`ya te envié la información del proyecto por WhatsApp`) and say goodbye. The call hangs up only after Twilio confirms that farewell finished playing. If the send fails she does not claim it was sent. A failed V2 send does not fall back to the template. After hang-up, pipeline analysis with `whatsappRequested` does the same immediate hand-off if the tool was not called. Manual re-analyze never hands off. Ladder-exhausted fallback still schedules the delayed welcome. After the customer replies on WhatsApp, the first inbound starts the same V2 opening as any other V2 lead (configured greeting, project teaser, motivation). V2 engine history omits `voice_transcript` rows so call lines do not skip that opening. The template-vs-free-form send rule is unchanged: template if the WhatsApp window is closed; V2 free-form only if the last WhatsApp inbound is inside 24h.

## WhatsApp confirmation after booking

`LeadVoiceBookingService.executeBook` fires `LeadVoiceBookingNotifierService.executeNotifyBooked` (best effort, never fails the booking). Needs a sendable `waId` (digit phone).

- **Conversation open** (`session.lastInboundAt` < 24h, `CUSTOMER_SERVICE_WINDOW_MS`): same free-form confirmation as the WhatsApp flow (`composeConfirmation`: text with advisor name + optional contacts vCard).
- **Window closed / never wrote**: the form's `voiceBookingTemplate` (approved Meta template) rendered by `LeadTemplateRendererService`. No template on the form → skipped (logged). Templates cannot carry the vCard; the advisor number goes inline.
- Sent via `LeadMessageDispatcherService` (`lead_conversation.send.v1`), logged in the session transcript.
- Template config: **global**, `lead_assistant_settings.voiceBookingTemplate` (`PATCH admin/customer/lead-assistant/settings` `{voiceBookingTemplate}`, `null` clears; 400 on unbound variables), edited in crm_lots_agents `/dashboard/lead-voice-calls` via the **Plantilla de confirmación** button (dialog; needs no voice form to exist). Optional per-form override `meta_lead_forms.voiceBookingTemplate` (API only, wins over the global one) ( variables must all be bound). Extra binding sources: `schedule_date` (`viernes 11 de diciembre`), `schedule_time` (`9:00 a. m.`), `advisor_name`, `advisor_whatsapp` (digits of `phone`, else `phoneJob`). Suggested variable names: `customer_name`, `date_schedule`, `time_schedule`, `user_name`, `company_name` (`business_name` source), `agent_whatsapp_number`.

## No-answer retries

- **Policy** (`lead_assistant_settings.voiceRetryPolicy`, `PATCH admin/customer/lead-assistant/settings`; always returned with defaults): `retryDelaysMinutes[]` (max 10, 1..10080 min each; delay `k` = wait after unanswered attempt `k`), `windowStartHour`/`windowEndHour` (Bogota, default 8-20, start < end). Default `[10,180,10,180,10]` = 2 calls now, 2 calls 3h later, 2 calls 3h after (6 total). Edited in crm_lots_agents `/dashboard/lead-voice-calls` → **Estrategia de reintentos**.
- **Unanswered** = Twilio `no-answer|busy|canceled|failed` on `call.voice_connection_closed` (→ `failed` + `failureReason: no_answer`), `voicemail`, `call.init_failed`, dial rejected for good (`dial_error`, `no_capacity` after max queue wait). A connected conversation that ends without booking/decline (`completed`) is only retried when the AI analysis finds a **bad connection** (see "AI call analysis").
- **Hook**: `LeadVoiceSessionService.executePatchVoiceStatus` hands an active (`dialing|in_progress`) call that ends `failed|voicemail` to `LeadVoiceRetryService`, which enqueues a `trigger: retry` job at `now + delay[voiceRetryIndex]` (pushed into the window) and increments `voiceRetryIndex` / sets `voiceNextRetryAt`. Ladder exhausted → `LeadVoiceAgentHandoffService` (V2 hand-off) or, when not applicable, session `status: abandoned`. `booked|declined` reset the index; `completed` does NOT (the analysis resets it only after a healthy conversation); a manual dial resets it and reopens an abandoned session.
- **V2 hand-off** (`voiceRetryPolicy.fallbackToAgent`, default `true`, toggle in the retry dialog): when the ladder is exhausted and `lead_assistant_settings.enabled` + `welcomeTemplate` exist and the lead-form campaign (`customer.metaLeadgenId`) has not received a welcome yet, the session becomes a clean V2 one (`buildLeadAgentSessionReset`, transcript kept, `lastTurnMessageId` = last lead line) and `MetaLeadFormQualificationScheduler.executeSchedule({..., flowStrategy:'lead_conversation_v2', forceSend:true})` sends the V2 welcome template (`forceSend` skips the "inbound already exists" check). The agent then continues scoring on WhatsApp. Off/not possible → `abandoned`. A WhatsApp request does **not** require `fallbackToAgent`. If the last WhatsApp inbound is inside 24h it sends the V2 flow now; otherwise it sends the welcome template immediately. Poor/none connection without a WhatsApp request still redials until the ladder ends.
- **Window**: `LeadVoiceCallWindowService` + `resolveNextCallWindowStart`. Applies to **re-dials only** (`trigger: retry`): scheduler `executeScheduleAt` and processor (`moveToDelayed` + `DelayedError`) keep them inside it. The **first dial** (Meta ingest, `executeSchedule`, delay = `outboundDelayMinutes`) and `trigger: manual` ignore it, so a hot lead is called at any hour.
- **Late voicemail**: hang-up events arrive in parallel, so `voicemail` may land after the session was patched `completed`. `reactToUnansweredCall` still hands that to the retry ladder, and skips it when a retry is already pending (`voiceNextRetryAt` in the future) so duplicate voicemail events do not skip ladder steps.
- **WhatsApp**: while the session is still `voice`, inbound WhatsApp stays transcript-only (no welcome/reminder/recovery) and still stamps `lastInboundAt`. WhatsApp contact happens after booking confirmation, after a WhatsApp request during/after the call, or after the retry ladder is exhausted. Stale reaper still closes orphaned calls as `completed` (not retried by the ladder: the call may have connected; the analysis may still flag it).

## AI call analysis (DeepSeek KPIs + bad-connection redial)

After `call.transcript_complete` (transcript stored, call marked `completed`), `LeadVoiceEventsService` fires `LeadVoiceCallAnalysisService.executeAnalyzeCall({callId, source:'pipeline'})` (fire-and-forget, never throws). Folder `src/lead-voice/analysis/`.

- **Signals (LLM)**: `LeadVoiceAnalysisLlmService` (DeepSeek, JSON mode, model env `LEAD_VOICE_ANALYSIS_LLM_MODEL` default `deepseek-chat`, 2 attempts) reads the `voice_transcript` lines of that call and returns `connection good|poor|none`, `projectQuestions[]`, `leadChoice schedule|info|none`, per-step `{asked, answered}` (`choice, motivation, payment, period, preferredTime, booked`), `declined`, `hostile`, `whatsappRequested`. No lead lines → LLM skipped, `connection: none`.
- **KPIs (code, auditable)**: `computeLeadVoiceCallKpis`. `flowScore` = answered / applicable steps (motivation+payment N/A when `leadChoice=schedule`; `booked` comes from the call status). `interestScore` 0-100: project question +25 (≥3 questions +10), choice schedule +25 / info +15, motivation +10, payment +10, period/preferredTime +10, booked +30 (floor 80), hostile -30, declined cap 10, `connection none` = 0. Level: ≥70 high, ≥40 medium, ≥15 low, else none. Weights in `constants/lead-voice-analysis.constants.ts`.
- **Stored** on `lead_voice_calls`: `analysis`, `analyzedAt`, `analysisModel`, `analysisError`.
- **WhatsApp request hand-off** (only `source:'pipeline'`): `whatsappRequested` → `LeadVoiceAgentHandoffService` with reason `whatsapp_request` and cancel any pending re-dial; skip the bad-connection redial. If the live tool already converted the session, hand-off is a no-op.
- **Bad connection redial** (`LeadVoiceBadConnectionService`, only `source:'pipeline'`): if the call is the latest attempt, still `completed|in_progress`, session `active`+`voice`, no retry pending: `poor|none` → call `failureReason: poor_connection` + `LeadVoiceRetryService.executeHandleUnanswered` (same ladder/window); `good` → `voiceRetryIndex = 0`. LLM failure/no transcript = treated as good. Manual/backfill analyses never redial and never hand off.
- **API**: `POST calls/:callId/analyze` (re-run, returns detail), `POST calls/analyze-pending?limit=25` (back-fill, max 100; helper `scripts/backfill-lead-voice-call-analysis.mongosh.js` lists pending calls). List/detail items carry `analysis`; filters `interest=none|low|medium|high`, `connection=good|poor|none`; lead groups add `interestScore/interestLevel/flowScore/projectQuestionCount`; summary adds `analyzedCalls, avgFlowScore, avgInterestScore, callsWithProjectQuestions, poorConnectionCalls, byInterest[]`.
- **UI**: drawer tab "Análisis IA", Interés/Guion columns, AI KPI row in the summary, interest/connection filters, `fallbackToAgent` switch in the retry dialog.

## Voice slots (WhatsApp unchanged)

|                       | WhatsApp default                    | Voice                                                                                   |
| --------------------- | ----------------------------------- | --------------------------------------------------------------------------------------- |
| Duration              | 30 min                              | **15 min**                                                                              |
| Night window (Bogotá) | 18–21                               | **18–20** (last start 19:45)                                                            |
| Calendar              | assignee-only when `assignedTo` set | **`pool_preferred`**: offer/book any free advance-leads user; prefer assignee when free |
| Listing               | period then list in chat            | period → probe today → day if available → window hour → confirm; no slot menus          |

Constants: `src/lead-voice/constants/lead-voice-slots.constants.ts` → `VOICE_CALL_SLOT_OPTIONS`.

## Env

| Service         | Vars                                                                                                                                                               |
| --------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| customers-ms    | `CRM_BACKEND_URL`, `OFFICE_BACK_INTERNAL_API_KEY`, `WHATSAPP_CLOUD_LEADS_PHONE_NUMBER_ID` (session key), Redis (`REDIS_URL` or default `localhost:6379`), RabbitMQ |
| office_back     | `VOICE_WEBSOCKET_URL` (`wss://…/twilio`), `USE_RABBITMQ=true`, Twilio pool rows `numberPurpose=voice_agent`, `RABBIT_QUEUE_CUSTOMERS_MS`, advance-leads ventors    |
| crm_voice_agent | Twilio SID/token, TwiML base (`/voice-agent/twiml`), `DEEPGRAM_API_KEY`, RabbitMQ; **no** customers-ms HTTP URL                                                    |

## Admin manual dial

- `POST customers-rest/admin/customer/leads/:customerId/start-voice-call` — **Bandeja de leads** entry: adopts/upgrades a voice session if needed, then enqueues dial (delay 0). Needs dialable customer phone.
- `POST customers-rest/admin/customer/lead-conversations/sessions/:sessionId/start-voice-call` — existing voice session only; blocked when `voiceCallStatus` is `dialing` / `in_progress` / `booked`.

UI: **Llamar ahora** on `/dashboard/leads` (row + detail strip). Confirm warns that an existing WhatsApp IA session on that number may switch to voice.

## Call audit ("Llamadas leads AI")

Session fields (`voiceCallStatus`, …) are overwritten each dial, so every attempt is also stored in `lead_voice_calls` (schema `LeadVoiceCall`).

- **Write path:** `LeadVoiceSessionService.executePatchVoiceStatus` → `LeadVoiceCallRecordService.executeRecordTransition` (never throws). `dialing` opens attempt n+1 (`trigger` = job `trigger`, `manual` for admin dials, else `auto`); `scheduled` is ignored; other statuses append to `events[]` of the latest attempt, terminal statuses set `endedAt`/`durationSeconds`. `completed` never replaces `booked`/`declined`/`voicemail`/`failed` (`resolveNextLeadVoiceCallStatus`).
- **Transcript link:** `persistTranscript` stamps `voiceCallId` on `voice_transcript` messages and sets `hasTranscript`.
- **Indexes:** `{startedAt:-1}`, `{sessionId:1,startedAt:-1}`, `{status:1,startedAt:-1}`.
- **Backfill (legacy, 1 synthetic attempt per voice session):** `mongosh "$MONGODB_URI" --file scripts/backfill-lead-voice-calls.mongosh.js` (idempotent).
- **API** (`admin/customer/lead-voice-calls/calls`, JWT, `from`/`to` = ISO instants, inclusive):
  - `GET ?from&to&status&trigger&projectId&search&page&limit` → flat `{items,total,page,limit}` (newest first).
  - `GET …&groupBy=lead` → one row per lead `{sessionId, attemptCount, latestStatus, isBooked, totalDurationSeconds, attempts[]}`; `status` keeps leads with ≥1 matching call (attempts shown unfiltered).
  - `GET summary?from&to…` → `{totalCalls, uniqueLeads, avgDurationSeconds, byStatus[]}` (ignores `status`).
  - `GET :callId` → `{call, attempts[]}`; `GET :callId/transcript` → `{items[{id,direction,body,timestamp}]}`.
  - `GET by-session/:sessionId` → `{sessionId, latestCallId, customerName, phone, hasWhatsappConversation}` (404 if the session is missing; `latestCallId` is null when never dialed). Used by the leads inbox drawer.
- **UI:** crm_lots_agents `/dashboard/lead-voice-calls` (`src/features/lead-voice-calls/`, reducer `leadVoiceCalls`, menu "Llamadas leads AI"). The same drawer opens from `/dashboard/leads` **Conversación IA**, with restart/delete on that inbox footer.
- Code: `lead-voice-call-record.service.ts`, `lead-voice-calls-admin.{controller,service}.ts`, `schemas/lead-voice-call.schema.ts`, `dto/lead-voice-calls-query.dto.ts`, `utils/build-lead-voice-calls-match.util.ts`.

## Number pool, dial queue and stale reaper

Twilio `voice_agent` numbers are leased in office_back (`isOccupied`, `occupiedByFlowId`, 5-min stale reclaim).

- **Dial queue:** office_back 503 → `LeadVoiceOfficeClientService` returns `reason:'no_capacity'`. `LeadVoiceOutboundService.executeDelayedDial` returns `{outcome:'done'|'requeue'}`; on `requeue` the processor does `job.updateData({capacityWaitStartedAt})` + `job.moveToDelayed(now+20s, token)` + `throw new DelayedError()` (same jobId, so cancel/reschedule still work). Session stays `scheduled` ("En cola") and no audit attempt is opened while queued. After `LEAD_VOICE_MAX_QUEUE_WAIT_MS` (20 min) → attempt opened (`dialing`) and closed `failed` with `failureReason:'no_capacity'`; other office errors → `failed` + `dial_error`. The `dialing` patch now happens only after office accepted the call.
- **Env overrides:** `LEAD_VOICE_CAPACITY_RETRY_MS`, `LEAD_VOICE_MAX_QUEUE_WAIT_MS` (defaults in `constants/lead-voice.constants.ts`).
- **Self-healing leases:** crm_voice_agent emits `call.voice_agent_started` on boot (`voice-agent-boot-notifier.service.ts`); office_back `MsEventsService` calls `TwilioNumbersService.releaseAllVoiceAgentLeases()`. Admin escape hatch: `PATCH twilio-numbers/release-lease {PNID}` (button "In use" chip in crm_lots_agents Twilio numbers list).
- **Stale reaper:** `LeadVoiceStaleCallsReaperService` (`@Cron` every 5 min) closes sessions in `dialing`/`in_progress` with `lastVoiceCallAt` older than `LEAD_VOICE_STALE_CALL_MS` (10 min) as `completed` through `executePatchVoiceStatus` (also closes the audit attempt).
- **Audit:** `failureReason` on `lead_voice_calls` / `LeadVoiceCallItem`; shown as a warning in the call drawer.

## Spoken brand / greeting

The brand the agent says is the CRM **Título de la marca** (`/dashboard/branding`): crm_lots_agents pushes it (debounced) to `PATCH admin/customer/lead-assistant/settings {businessName}`; `LeadVoiceOutboundService.resolveBrand` reads it (fallback `LEAD_CONVERSATION_BRAND`). `buildLeadVoicePrompt` puts `SALUDO_INICIAL: <greeting>` as first line; crm_voice_agent (`extractLeadVoiceGreeting`) uses it as `agent.greeting` and strips it from the LLM prompt (old hardcoded "La Ceiba" only as fallback).

## Code

- customers-ms: `src/lead-voice/`
- office_back: `src/features/internal-voice/`
- crm_voice_agent: leadVoice branch in `twilio.gateway.ts` + `lead-voice/lead-voice-customers-client.service.ts` + `lead-voice/lead-voice-hangup.util.ts`
