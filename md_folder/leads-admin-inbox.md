# Leads admin inbox

Customer is SoR. Leads are `Customer` rows with `lifecycleStatus` + `leadSources` (no separate Lead collection).

## Schema

- `lifecycleStatus`: `lead` | `customer` (ingress creates as `lead`; convert promotes)
- `leadSources[]`: `meta_form` | `whatsapp_lead_conversation` | `whatsapp_inbound` | `manual` | `webinar` (append-only)
- Indexes: `{ lifecycleStatus, createdAt }`, `{ leadSources }`

## Ingress tags

| Path | Source tag |
|---|---|
| Meta leadgen | `meta_form` |
| WA lead conversation | `whatsapp_lead_conversation` |
| WA Meta webhook create | `whatsapp_inbound` |
| Manual admin create | `manual` |
| Webinar | `webinar` |

Assign may set `assignedTo` while lifecycle stays `lead` until convert.

## Admin API (JWT `/admin/customer`)

- `GET admin/customer/leads` — filters: `lifecycleStatus`, `source`, `formId` (Meta Graph form id via `meta_lead_campaigns.formId`/`graphFormId`), `assignedTo`, `search`, `from`, `to`, `page`, `limit`. Default filter = leads **and** converted customers with `leadSources`, plus legacy prospect heuristics. Use `lifecycleStatus=lead|customer` to narrow.
- List items may include `metaFormId` / `metaFormName` enriched from the linked campaign.
- `POST admin/customer/leads/:id/convert` — body `{ assignToUserId? }` → `lifecycleStatus=customer`, `isProspect=false`, optional assign.
- Assignee on a lead row is `customer.assignedTo`. Inbox edits it with existing `PATCH admin/customer/:customerId/assignee` `{ assignedTo }` (empty string unassigns). This does **not** move a pending AI call; reassign that from the lead-calls agenda.

**Routing:** `CustomerLeadsAdminController` must load before `CustomerAdminController` (static `leads` vs `:customerId`).

**Legacy:** docs missing `lifecycleStatus` with `isProspect: false` resolve as `customer` (`isPromoted`) so Convert is hidden. Backfill sets explicit `lifecycleStatus` where missing.

## Admin UI

`crm_lots_agents` → `/dashboard/leads` (menu Leads → Bandeja). Form picker filter (registered Meta forms). Table + detail strip show `metaFormName` when present. **Asesor** column (and the lead summary strip) is click-to-edit: popover picker writes `assignedTo` via `PATCH admin/customer/:id/assignee`. Picker lists enabled `physical` or `assignAdvanceLeads` users, plus the current assignee. Reuses `CustomerDetailDialogCP` + lead summary strip; convert CTA with optional ventor assign. Convert CTA is hidden when `assignedTo` is set (or when already promoted).

**Conversación IA:** opens the same WhatsApp + AI VoIP drawer as `/dashboard/lead-voice-calls` (`LeadVoiceCallDrawerCP`). Lookup is `GET admin/customer/lead-voice-calls/calls/by-session/:sessionId` (`latestCallId` may be null). WhatsApp-only sessions show the WhatsApp panel; a latest call adds the VoIP transcript/analysis/attempts tabs. The leads drawer footer has **Reiniciar flujo** and **Eliminar conversación** (same admin APIs as `/dashboard/lead-conversations`). List rows may include `scheduledCall` (next pending call). `scheduledCall.ventorName` is the office user display name for the call `userId` (`POST internal/users/by-ids`), not the raw id.
