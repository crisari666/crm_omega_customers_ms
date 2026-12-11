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
7. Outcomes + transcript: voice → office_back → `customers.lead_voice.event.v1` → messages + `customer_call_logs`.

## Script order

Warm, one beat at a time. Lead-voice speak speed `1.0`. Think model override: OpenAI **`gpt-4o-mini`** `temperature: 0.5` (recruiting keeps `config_lotes.json` think-fast).

1. Greet as **Verónica, asistente comercial**. Mirror *hola/buenas noches*; *“Muy bien, gracias”* only for *¿cómo estás?*. Then Meta interest / project name (quotes stripped for TTS; never “¿sigues interesado?”).
2. **First decision:** agendar llamada de 15 min con asesor **o** más información del proyecto.
3. **Agendar:** skip motive/payment; go straight to booking (franja → today probe → day → hour → confirm → book).
4. **Más información:** short overview (no invent prices) → build/invest → payment (+ financed line) → **offer to schedule** → same booking path.
5. Booking: franja → silent today probe (`todayAvailable` only; **empty slots**, never read times to the lead) → ask preferred hour → confirm **one** time (never “¿A las X o a las Y?”) → `bookAdvisorSlot` → full success line (advisor name + farewell; do not truncate). Confirm list persists `voicePendingBookAt`; book prefers that ISO over an invented LLM date.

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

## Code

- customers-ms: `src/lead-voice/`
- office_back: `src/features/internal-voice/`
- crm_voice_agent: leadVoice branch in `twilio.gateway.ts` + `lead-voice/lead-voice-customers-client.service.ts`
