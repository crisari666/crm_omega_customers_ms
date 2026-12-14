/**
 * One-off, idempotent mongosh backfill for the "Llamadas leads AI" audit view.
 *
 * Usage:
 *   mongosh "$MONGODB_URI" --file scripts/backfill-lead-voice-calls.mongosh.js
 *
 * Sessions only kept the LAST voice call state, so history before the `lead_voice_calls`
 * collection existed is limited to one synthetic attempt per voice session
 * (startedAt = lastVoiceCallAt). Voice transcript lines of that session are linked to it.
 * Sessions that already have a call row are skipped.
 */
const SKIPPED_STATUSES = ['', 'scheduled'];
const OPEN_STATUSES = ['dialing', 'in_progress'];

let created = 0;
let linkedMessages = 0;

db.lead_conversation_sessions
  .find({
    flowVersion: 'voice',
    lastVoiceCallAt: { $exists: true, $ne: null },
    voiceCallStatus: { $exists: true, $nin: SKIPPED_STATUSES },
  })
  .forEach((session) => {
    if (db.lead_voice_calls.countDocuments({ sessionId: session._id }, { limit: 1 }) > 0) return;
    const startedAt = session.lastVoiceCallAt;
    const status = session.voiceCallStatus;
    const isOpen = OPEN_STATUSES.includes(status);
    const hasTranscript =
      db.lead_conversation_messages.countDocuments(
        { sessionId: session._id, kind: 'voice_transcript' },
        { limit: 1 },
      ) > 0;
    const now = new Date();
    const inserted = db.lead_voice_calls.insertOne({
      sessionId: session._id,
      customerId: session.customerId,
      attempt: 1,
      trigger: 'auto',
      phone: session.waId || '',
      ...(session.projectId ? { projectId: session.projectId } : {}),
      ...(session.projectTitle ? { projectTitle: session.projectTitle } : {}),
      status,
      ...(session.voiceFromNumber ? { fromNumber: session.voiceFromNumber } : {}),
      ...(session.voiceCallSid ? { callSid: session.voiceCallSid } : {}),
      startedAt,
      ...(isOpen ? {} : { endedAt: startedAt }),
      ...(status === 'booked' && session.scheduledAt ? { scheduledAt: session.scheduledAt } : {}),
      ...(session.assignedVentorId ? { assignedVentorId: session.assignedVentorId } : {}),
      hasTranscript,
      events: [{ status, at: startedAt }],
      createdAt: now,
      updatedAt: now,
      __v: 0,
    });
    created += 1;
    if (hasTranscript) {
      const linked = db.lead_conversation_messages.updateMany(
        { sessionId: session._id, kind: 'voice_transcript', voiceCallId: { $exists: false } },
        { $set: { voiceCallId: inserted.insertedId } },
      );
      linkedMessages += linked.modifiedCount;
    }
  });

db.lead_voice_calls.createIndex({ startedAt: -1 });
db.lead_voice_calls.createIndex({ sessionId: 1, startedAt: -1 });
db.lead_voice_calls.createIndex({ status: 1, startedAt: -1 });
printjson({ callsCreated: created, transcriptMessagesLinked: linkedMessages });
