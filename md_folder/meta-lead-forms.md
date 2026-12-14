# Meta Lead Forms registry

Admin registry (`meta_lead_forms`) maps Meta Lead Ads **formId** / **formName** → CRM flow.

## Flows

| `flowStrategy` | Behavior |
|---|---|
| `immediate_assign` | Upsert customer + ventor assign (no BBQ template). Strategy is stamped on `meta_lead_campaigns.flowStrategy`. Lead-conversation bot **must not** reassign `assignedTo` (admin reassign still allowed). **Default assign pool (physical only):** office users with `level=ventor`, `physical=true`, `enable=true`, and `autoCustomerAssignmentDisabled ≠ true` (`GET internal/ventors/physical-assignment-candidates`). **`assignAdvanceLeads` is ignored** for form assign — that flag is only for AI-qualified call slots. Staff with only “Asignar Leads Calificados” and auto-assign OFF do not receive Instant Form leads (by design). |
| `lead_conversation` | Upsert customer **without** assign (unless form distribution is on); schedule delayed WhatsApp template on leads line. Bot may assign when a call is booked. |
| `lead_conversation_v2` | Same ingest as `lead_conversation` (upsert **without** assign unless form distribution is on, delayed welcome on leads line, bot may assign on booking) but the conversation runs the V2 AI assistant (`lead-conversation-v2.md`). Creating/updating a form with this strategy returns 409 until the assistant `welcomeTemplate` is configured (`/dashboard/lead-assistant`). |
| `lead_conversation_voice` | Upsert **without** WhatsApp welcome. Adopts `flowVersion: voice` session and schedules BullMQ `lead-voice-outbound` (same delay setting). AI dials the lead via `crm_voice_agent` + Twilio VoiceAgent pool; short script confirms interest and books advisor slot. See `lead-conversation-voice.md`. |

### Voice booking template (voice forms only)

`voiceBookingTemplate?: LeadTemplateRef` on `meta_lead_forms` (create/update DTO field; `null` on update clears it; ignored for other strategies; 400 when a body variable has no binding). Sent after a voice booking when the lead has no open 24h WhatsApp window. Inside the window the free-form confirmation + advisor card is sent instead. Optional per-form override (API only; the UI never sends it). The default lives in `lead_assistant_settings.voiceBookingTemplate`, edited in `/dashboard/lead-voice-calls` (button + dialog), so it works with no voice form defined. See `lead-conversation-voice.md`.

### Per-form lead distribution (opt-in)

Optional fields on `meta_lead_forms`:

| Field | Default | Meaning |
|---|---|---|
| `leadsDistributionEnabled` | `false` | When true, ingest assigns from this form’s pool before the strategy branch. |
| `leadsDistribution` | `[]` | `{ userId, leads: customerId[], total }[]` — mapped agents + counters. |

**When enabled** (any `flowStrategy`): after customer upsert, pick the pool entry with the lowest `total` (tie-break: `userId` ascending), set `customer.assignedTo` if empty, then `$push` the customer id and `$inc` `total` on that entry. Conversation booking later keeps that assignee.

**When disabled:** current behavior — `immediate_assign` uses the global physical least-load pool; `lead_conversation*` leave unassigned at ingest.

Admin create/update: send `leadsDistributionEnabled` + `distributionUserIds: string[]`. Server **merges** the pool (keeps `{leads,total}` for still-selected users; new users start at `total: 0`). Enabling with an empty pool returns 400.

If no enabled registry row matches: **hardcoded safety net** still runs for `datos_clientes*` / `formulario_asado*`. Other names skip assign (campaign saved with skip note). Legacy campaigns may omit `flowStrategy`; bot still keeps any existing `assignedTo`.

## Campaign → project registry

Collection `meta_lead_ad_campaigns` maps Meta **`campaignId`** → RAG `projectId` (required `campaignName`; optional `adId` / `adName` metadata; `projectTitle`, `enabled`).

- Gateway Graph leadgen returns `campaign_id`; ad Graph fetch can also supply `campaignId` / `adName`. Envelope uses `adMeta.campaignId` else lead `campaign_id` (`graph.campaignId`, `mappedFields.campaign_id`).
- Campaign row stores `graphAdId`, `graphAdName`, `graphCampaignId`, `graphCampaignName`.
- On customer upsert, enabled **campaign** registry match seeds `customer.interestedProjects` and stamps `meta_lead_campaigns.resolvedProjectId`.
- Instant Form WhatsApp inbound uses this mapping to send **project intro** instead of ask-project (see `lead-conversation.md`). All ads under one campaign share the same project mapping.

Admin: `admin/customer/meta-lead-forms/ad-campaigns` CRUD (static routes on the forms controller, above `:id`, so Nest does not treat `ad-campaigns` as a form ObjectId). Stats include `registeredCampaigns` / `unregisteredCampaigns` (distinct `graphCampaignId` not in registry, each with nested ads).

## Delay setting

Singleton `meta_lead_form_settings` (`key: default`):

- `outboundDelayMinutes` (default **2**)
- Admin: `GET/PATCH admin/customer/meta-lead-forms/settings`

On `lead_conversation` / `lead_conversation_v2` ingest → BullMQ job `meta-lead-form-qualification` delayed by that value. Inbound on leads line cancels job by phone/waId. On fire: skip if session already has inbound; else send welcome **template** via `lead_conversation.send.v1` (`kind: template`).

On `lead_conversation_voice` ingest → BullMQ job `lead-voice-outbound` uses the **same** delay; no WhatsApp template.

### V2 welcome and session adoption (`lead_conversation_v2`)

The delayed job carries `flowStrategy` + `formId`. Before scheduling it, `LeadAgentSessionAdoptionService.executeAdopt({phone, formId})` converts the newest session for that phone to V2 when it is `active` in `initial`/`ask_project` with score 0, or `disqualified`/`abandoned` (then fully reset). `scheduled` and already-V2 sessions are left alone; any other V1 session stays V1.

On fire the welcome is `settings.welcomeTemplate` (e.g. `lead_v2_welcome`, variables from customer first name, assistant name, business name, project title via campaign registry) rendered by the template renderer; if missing or assistant disabled it falls back to the V1 template below. After a successful send, and only if `WHATSAPP_CLOUD_LEADS_PHONE_NUMBER_ID` is set, a V2 session is upserted on `{waId, phoneNumberId}` (`step: v2_conversation`, stage `opening`), the transcript row is written with `templateName`, and the first recovery step is scheduled. The customer's first reply (e.g. quick-reply button text) is then handled by the V2 engine. Without a V1 session the resolver also picks V2 on first inbound from the newest `meta_lead_campaigns.flowStrategy`.

## Ceiba leadgen + CTWA WhatsApp redirect

Same Instant Form often hits Page `leadgen` (`POST /webhooks/ceiba` → `customers.meta.leadgen.ingest.v1`) **and** redirects the user into the leads WhatsApp line (`POST /webhooks/lead_conversation`). Leadgen owns Customer upsert / optional ventor assign. The CTWA inbound must resolve the **same** Customer (phone in form text when Meta omits `from`) and must not steal `assignedTo` when the bot later books a call slot. See `lead-conversation.md` § Ceiba leadgen ↔ CTWA WhatsApp bridge.

## Env

| Var | Default |
|---|---|
| `META_LEAD_FORM_WELCOME_TEMPLATE_NAME` | `lead_conversation_welcome` |
| `META_LEAD_FORM_WELCOME_TEMPLATE_LANGUAGE` | `es` |

Template must be approved on the **leads** WABA (24h window). Body param: `contact_name`.

## Form ↔ lead link

Soft join via `meta_lead_campaigns`: `formId` / `graphFormId` / `graphFormName` (+ optional `flowStrategy`). Customer links by `metaLeadgenId` ↔ campaign `leadgenId` (and `customerId` on campaign). Registry is config-only at ingest.

Indexes: `{ formId: 1, createdAt: -1 }`, `{ graphFormId: 1, createdAt: -1 }`, `{ graphAdId: 1 }` (sparse via optional field).

## Admin API

`admin/customer/meta-lead-forms` — list / get / create / patch / delete (JWT admin).

- `GET admin/customer/meta-lead-forms/stats` — form aggregates + `registeredCampaigns` / `unregisteredCampaigns` (nested ads).
- `admin/customer/meta-lead-forms/ad-campaigns` — campaign→project CRUD.
- `GET admin/customer/assignment-timeline` — ventor × time assignment events (`assignedAt` + `arrivedAt`, optional `flowStrategy`); UI on `/dashboard/leads`. See `assignment-timeline.md`.

## Gateway

`resolveRouteTarget` prefixes **unchanged**. Additive: `unknown` form names also emit `customers.meta.leadgen.ingest.v1` so registry can match.

## UI

crm_lots_agents → `/dashboard/meta-lead-forms` (ClientesV2, crmAdminOnly). Form registry + campaign→project section (campaign list with nested ads, unregistered campaigns with **Create campaign**, project Autocomplete).
