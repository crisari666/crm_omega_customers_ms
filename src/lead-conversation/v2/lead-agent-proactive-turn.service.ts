import { Injectable, Logger } from '@nestjs/common';
import { Types } from 'mongoose';
import { LEAD_AGENT_HISTORY_LIMIT } from '../constants/lead-conversation.constants';
import { LeadConversationMessageLogService } from '../lead-conversation-message-log.service';
import { LeadConversationSessionService, type LeadSessionSnapshot } from '../lead-conversation-session.service';
import { LeadMessageDispatcherService } from '../lead-message-dispatcher.service';
import { LeadWhatsappSenderService } from '../lead-whatsapp-sender.service';
import type { LeadConversationMessage } from '../schemas/lead-conversation-message.schema';
import type { OutboundMessagePlan } from '../types/outbound-message-plan.type';
import type { StepTransition } from '../types/step-transition.type';
import { isInstantFormDump } from '../utils/extract-form-fields-from-lead-text.util';
import { isLeadVoiceTranscriptMessage } from '../utils/is-lead-voice-transcript-message.util';
import { LeadAgentEngineService } from './lead-agent-engine.service';
import { LeadAgentSideEffectsService } from './lead-agent-side-effects.service';
import type { LeadAgentHistoryMessage } from './types/lead-agent-history-message.type';
import type { LeadAgentPendingMessage } from './types/lead-agent-pending-message.type';
import type { LeadAgentTurnOutcome } from './types/lead-agent-turn-outcome.type';
import { buildLeadAgentSessionView } from './utils/build-lead-agent-session-view.util';

const MAX_TURN_ATTEMPTS = 3 as const;

type StoredMessage = LeadConversationMessage & { readonly _id: Types.ObjectId };

/**
 * Answers the last WhatsApp inbound of a V2 session immediately and verifies the first send.
 * Used when a voice lead asks to continue on WhatsApp inside the 24h window.
 */
@Injectable()
export class LeadAgentProactiveTurnService {
  private readonly logger = new Logger(LeadAgentProactiveTurnService.name);

  constructor(
    private readonly sessionService: LeadConversationSessionService,
    private readonly messageLog: LeadConversationMessageLogService,
    private readonly engine: LeadAgentEngineService,
    private readonly sideEffects: LeadAgentSideEffectsService,
    private readonly sender: LeadWhatsappSenderService,
    private readonly dispatcher: LeadMessageDispatcherService,
  ) {}

  /** True when the V2 turn ran and the first WhatsApp message was accepted with a wamid. */
  async executeSendLatestTurn(sessionId: string): Promise<boolean> {
    for (let attempt = 1; attempt <= MAX_TURN_ATTEMPTS; attempt += 1) {
      const loaded = await this.executeLoad(sessionId);
      if (loaded === null) return false;
      const outcome = await this.executeEngineTurn(loaded.session, loaded.latest);
      const updated = await this.sessionService.applyTransition(
        loaded.session,
        this.buildTransition(outcome, loaded.latest),
        loaded.latest.timestamp,
      );
      if (updated) {
        return this.executeSendAndEffects(updated, outcome);
      }
      this.logger.warn(`Proactive V2 turn ${sessionId} lock conflict (attempt ${attempt}/${MAX_TURN_ATTEMPTS})`);
    }
    this.logger.warn(`Proactive V2 turn ${sessionId} dropped after ${MAX_TURN_ATTEMPTS} conflicts`);
    return false;
  }

  private async executeLoad(
    sessionId: string,
  ): Promise<{ readonly session: LeadSessionSnapshot; readonly latest: StoredMessage } | null> {
    const session = await this.sessionService.findById(sessionId);
    if (!session || session.flowVersion !== 'v2') return null;
    if (session.optedOutAt || session.status === 'disqualified') return null;
    const latest = (await this.messageLog.findLatestInbound(session._id)) as StoredMessage | null;
    if (!latest) return null;
    return { session, latest };
  }

  private async executeEngineTurn(
    session: LeadSessionSnapshot,
    latest: StoredMessage,
  ): Promise<LeadAgentTurnOutcome> {
    const recent = (await this.messageLog.findRecent(session._id, LEAD_AGENT_HISTORY_LIMIT)) as StoredMessage[];
    const latestId = String(latest._id);
    return this.engine.executeTurn({
      session: buildLeadAgentSessionView(session),
      history: recent
        .filter((row) => String(row._id) !== latestId && !isLeadVoiceTranscriptMessage(row))
        .map(toHistoryMessage),
      pendingMessages: [toPendingMessage(latest)],
    });
  }

  private buildTransition(outcome: LeadAgentTurnOutcome, latest: StoredMessage): StepTransition {
    return {
      ...outcome.transition,
      sessionPatch: {
        ...outcome.transition.sessionPatch,
        lastTurnMessageId: String(latest._id),
        recovery: { anchorAt: latest.timestamp, sentStepIds: [] },
      },
    };
  }

  private async executeSendAndEffects(
    session: LeadSessionSnapshot,
    outcome: LeadAgentTurnOutcome,
  ): Promise<boolean> {
    const sent = await this.executeSendVerified(session, outcome.transition.outbound);
    await this.sideEffects.executeRun({
      session,
      transition: outcome.transition,
      usedFaqIds: outcome.usedFaqIds,
      skipDispatch: true,
      ...(outcome.unansweredQuestion !== undefined ? { unansweredQuestion: outcome.unansweredQuestion } : {}),
      ...(outcome.capturePatch !== undefined ? { capturePatch: outcome.capturePatch } : {}),
    });
    return sent;
  }

  private async executeSendVerified(
    session: LeadSessionSnapshot,
    messages: readonly OutboundMessagePlan[],
  ): Promise<boolean> {
    const first = messages[0];
    if (first == null) return false;
    const result = await this.executeSendFirst(session.waId, first);
    await this.messageLog.saveOutbound({
      sessionId: session._id,
      customerId: session.customerId,
      plan: first,
      wamid: result.wamid,
      delivered: result.success,
      ...(result.errorCode !== undefined ? { errorCode: result.errorCode } : {}),
    });
    if (!result.success || result.wamid == null || result.wamid.trim() === '') return false;
    await this.executeEnqueueRemaining(session, messages);
    return true;
  }

  private async executeSendFirst(
    to: string,
    plan: OutboundMessagePlan,
  ): Promise<{ readonly success: boolean; readonly wamid?: string; readonly errorCode?: number }> {
    try {
      return await this.sender.executeSend(to, plan);
    } catch (err: unknown) {
      const message = err instanceof Error ? err.message : String(err);
      this.logger.warn(`Proactive V2 first send failed to=${to}: ${message}`);
      return { success: false };
    }
  }

  private async executeEnqueueRemaining(
    session: LeadSessionSnapshot,
    messages: readonly OutboundMessagePlan[],
  ): Promise<void> {
    if (messages.length < 2) return;
    await this.dispatcher.executeEnqueueStep({
      sessionId: String(session._id),
      customerId: String(session.customerId),
      to: session.waId,
      messages,
      index: 1,
    });
  }
}

const toHistoryMessage = (row: LeadConversationMessage): LeadAgentHistoryMessage => ({
  direction: row.direction,
  body: row.body ?? '',
});

const toPendingMessage = (row: LeadConversationMessage): LeadAgentPendingMessage => ({
  text: row.body ?? '',
  ...(isInstantFormDump(row.body ?? '') ? { isInstantFormDump: true } : {}),
  ...(row.interactiveReplyId !== undefined && row.interactiveReplyId.length > 0
    ? { replyId: row.interactiveReplyId }
    : {}),
});
