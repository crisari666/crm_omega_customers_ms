/**
 * Read-only helper to back-fill the AI analysis (KPIs) of old voice calls.
 *
 * Usage:
 *   mongosh "$MONGODB_URI" --file scripts/backfill-lead-voice-call-analysis.mongosh.js
 *
 * The analysis needs DeepSeek, so it runs inside the service, not in mongosh. This script only
 * lists the calls that have a transcript and no analysis yet. To analyze them (never re-dials):
 *   POST admin/customer/lead-voice-calls/calls/analyze-pending?limit=25   (JWT `token` header, repeat until processed=0)
 *   POST admin/customer/lead-voice-calls/calls/:callId/analyze            (one call)
 */
const pending = db.lead_voice_calls
  .find({ hasTranscript: true, analysis: { $exists: false } }, { _id: 1, phone: 1, status: 1, startedAt: 1 })
  .sort({ startedAt: -1 })
  .toArray();

print(`Calls with transcript and no analysis: ${pending.length}`);
pending.slice(0, 50).forEach((call) => {
  print(`${call._id} ${call.phone} ${call.status} ${call.startedAt.toISOString()}`);
});
