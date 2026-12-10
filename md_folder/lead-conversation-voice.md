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

1. Greet as **Verónica, asistente comercial**. If the lead greets or asks how you are, **answer first** (“Muy bien, gracias”), then continue with Meta interest / project name (no nested quote noise; never “¿sigues interesado?”).
2. Build vs invest → `setBuyerMotivation` (short warm ack OK before next question).
3. Financiado / de contado → `setPaymentMethod`. If financed: excelentes precios / no cobran intereses.
4. Explain 15-minute sales-agent call.
5. Franja: **en la mañana / en la tarde / en la noche** (never bare “mañana” for the period).
6. Day: ask **hoy o mañana** only if that period is still open today (Bogotá hour `< endHour`). If already closed (e.g. 6pm + morning), do **not** offer hoy — schedule **mañana** (`dayPreference=tomorrow`). Server coerces today→tomorrow when the period is closed. “Mañana en la mañana” = `morning` + `tomorrow`.
7. Announce that period’s fixed Bogotá window (`VOICE_CALL_PERIOD_WINDOWS`: morning 9–12, afternoon 14–17, night 18–20) and ask preferred hour, e.g. *“Entre la franja horaria de 9 a 12, ¿a qué hora te gustaría recibir la llamada?”*. Never mention cupos / “horarios disponibles” / slot menus / “a. m.” / “p. m.”.
8. Silent `listAdvisorSlots` with period + day + `preferredTime`; speak exactly: *“Para confirmar tu respuesta, ¿quieres que te llame el asesor {hoy|mañana} a las {hora} …?”*; `bookAdvisorSlot` exact ISO on accept.
9. On successful book, say the assigned advisor name from the tool message (*“Te llamará el asesor {nombre}”*) then brief goodbye; do not invent a name. `declineInterest` only on explicit rejection.

## Voice slots (WhatsApp unchanged)

|                       | WhatsApp default                    | Voice                                                                                   |
| --------------------- | ----------------------------------- | --------------------------------------------------------------------------------------- |
| Duration              | 30 min                              | **15 min**                                                                              |
| Night window (Bogotá) | 18–21                               | **18–20** (last start 19:45)                                                            |
| Calendar              | assignee-only when `assignedTo` set | **`pool_preferred`**: offer/book any free advance-leads user; prefer assignee when free |
| Listing               | period then list in chat            | period → day → announce window → preferred hour → silent closest 1–2; no slot menus     |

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
