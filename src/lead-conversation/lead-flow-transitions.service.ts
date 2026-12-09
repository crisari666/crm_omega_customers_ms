import { Injectable } from '@nestjs/common';
import { Types } from 'mongoose';
import { MAX_QUESTION_RETRIES } from './constants/lead-conversation.constants';
import { LeadCallSlotService } from './lead-call-slot.service';
import { LeadMessageComposerService } from './lead-message-composer.service';
import { LEAD_CALL_PERIODS, type LeadCallPeriod } from './types/lead-call-period.type';
import type { LeadConversationSession } from './schemas/lead-conversation-session.schema';
import type { LeadPaymentMethod } from './types/lead-conversation-answers.type';
import { LeadConversationStep } from './types/lead-conversation-step.enum';
import type { LeadProject } from './types/lead-project.type';
import type { StepTransition } from './types/step-transition.type';
import type { ProjectKnowledge } from './v2/types/project-knowledge.type';

/** Reusable transitions shared by several step handlers. */
@Injectable()
export class LeadFlowTransitionsService {
  constructor(
    private readonly composer: LeadMessageComposerService,
    private readonly callSlots: LeadCallSlotService,
  ) {}

  async buildAskProject(session: Readonly<LeadConversationSession>): Promise<StepTransition> {
    return {
      nextStep: LeadConversationStep.AskProject,
      outbound: await this.composer.composeAskProject(session.firstName),
      expectsReply: true,
    };
  }

  /** V2 mid-chat project selector (same option ids as V1 ask_project). */
  async buildProjectPicker(body?: string): Promise<StepTransition> {
    return {
      nextStep: LeadConversationStep.V2Conversation,
      outbound: await this.composer.composeProjectPicker(body),
      expectsReply: true,
    };
  }

  /** V2 motivation reply buttons (construir / inversión / explorando). */
  buildAskMotivation(body?: string): StepTransition {
    return {
      nextStep: LeadConversationStep.V2Conversation,
      outbound: this.composer.composeAskMotivation(body),
      expectsReply: true,
    };
  }

  /** V2 project teaser from omega_rag shortDescription after project pick. */
  buildProjectTeaser(project: Pick<ProjectKnowledge, 'title' | 'shortDescription'>): StepTransition {
    return {
      nextStep: LeadConversationStep.V2Conversation,
      outbound: this.composer.composeProjectTeaser(project),
      expectsReply: false,
    };
  }

  buildAskTimeToBuy(body?: string): StepTransition {
    return {
      nextStep: LeadConversationStep.V2Conversation,
      outbound: this.composer.composeAskTimeToBuy(body),
      expectsReply: true,
    };
  }

  buildAskPaymentCapture(body?: string): StepTransition {
    return {
      nextStep: LeadConversationStep.V2Conversation,
      outbound: this.composer.composeAskPaymentCapture(body),
      expectsReply: true,
    };
  }

  buildFinancingOffer(project: ProjectKnowledge, showTotals = false): StepTransition {
    return {
      nextStep: LeadConversationStep.V2Conversation,
      outbound: this.composer.composeFinancingOffer(project, showTotals),
      expectsReply: false,
    };
  }

  /** V2 financed path: lot picker with monthly cuotas (interactive). */
  buildFinancingLotPicker(project: ProjectKnowledge): StepTransition {
    return {
      nextStep: LeadConversationStep.V2Conversation,
      outbound: this.composer.composeFinancingLotPicker(project),
      expectsReply: true,
    };
  }

  /** Ack after a financed lot size tap. */
  buildLotChoiceAck(area: number): StepTransition {
    return {
      nextStep: LeadConversationStep.V2Conversation,
      outbound: this.composer.composeLotChoiceAck(area),
      expectsReply: false,
    };
  }

  buildAskNextStep(body?: string): StepTransition {
    return {
      nextStep: LeadConversationStep.V2Conversation,
      outbound: this.composer.composeAskNextStep(body),
      expectsReply: true,
    };
  }

  /** Always-on schedule CTA for buyer-qualified continue turns (call button only). */
  buildAskScheduleCall(body?: string): StepTransition {
    return {
      nextStep: LeadConversationStep.V2Conversation,
      outbound: this.composer.composeAskScheduleCall(body),
      expectsReply: true,
    };
  }

  buildAskUrgency(body?: string): StepTransition {
    return {
      nextStep: LeadConversationStep.V2Conversation,
      outbound: this.composer.composeAskUrgency(body),
      expectsReply: true,
    };
  }

  buildAskDecisionMaker(body?: string): StepTransition {
    return {
      nextStep: LeadConversationStep.V2Conversation,
      outbound: this.composer.composeAskDecisionMaker(body),
      expectsReply: true,
    };
  }

  /** Project intro sequence; skips straight to the payment question when the project has no lot options. */
  buildProjectIntro(session: Readonly<LeadConversationSession>, project: LeadProject): StepTransition {
    const sessionPatch = { projectId: project.id, projectTitle: project.title, isAllProjects: false };
    const outbound = this.composer.composeProjectIntro(session.firstName, project);
    const hasLotQuestion = outbound.some((message) => (message.options ?? []).length > 0);
    if (hasLotQuestion) {
      return { nextStep: LeadConversationStep.AskLotRange, sessionPatch, outbound, expectsReply: true };
    }
    return {
      nextStep: LeadConversationStep.AskPayment,
      sessionPatch,
      outbound: [...outbound, ...this.composer.composeAskPayment(session.firstName)],
      expectsReply: true,
    };
  }

  buildAskSchedule(paymentMethod?: LeadPaymentMethod, isAllProjects?: boolean): StepTransition {
    return {
      nextStep: LeadConversationStep.AskSchedule,
      ...(isAllProjects ? { sessionPatch: { isAllProjects: true } } : {}),
      outbound: this.composer.composeAskSchedule(paymentMethod),
      expectsReply: true,
    };
  }

  /**
   * Free 30-minute slots of the period (list), or the "no slots" notice + period buttons when none is free.
   * `isTaken` prefixes the "that slot was just taken" notice.
   * Pass `customerId` so already-assigned leads only see their ventor's free times.
   */
  async buildAskCallSlot(
    period: LeadCallPeriod,
    isTaken = false,
    customerId?: Types.ObjectId,
  ): Promise<StepTransition> {
    const slots = await this.callSlots.findFreeSlots(period, new Date(), customerId);
    if (slots.length === 0) {
      return {
        nextStep: LeadConversationStep.AskSchedule,
        answersPatch: { horarioLlamada: period },
        outbound: this.composer.composeNoCallSlots(),
        expectsReply: true,
      };
    }
    return {
      nextStep: LeadConversationStep.AskCallSlot,
      answersPatch: { horarioLlamada: period },
      outbound: this.composer.composeAskCallSlot(period, slots, isTaken),
      expectsReply: true,
    };
  }

  /**
   * Re-asks the last question up to {@link MAX_QUESTION_RETRIES} times, then stays silent.
   * The project list and the call slot list are recomposed because they may have changed since sent.
   */
  async buildRetry(session: Readonly<LeadConversationSession>): Promise<StepTransition> {
    if (session.retryCount >= MAX_QUESTION_RETRIES) {
      return this.buildNoop(session);
    }
    const period = session.answers?.horarioLlamada;
    if (session.step === LeadConversationStep.AskCallSlot && period && LEAD_CALL_PERIODS.includes(period)) {
      const fresh = await this.buildAskCallSlot(period, false, session.customerId);
      return { ...fresh, outbound: this.composer.composeRetry(fresh.outbound), isRetry: true };
    }
    const lastQuestion =
      session.step === LeadConversationStep.AskProject
        ? await this.composer.composeAskProject(session.firstName)
        : (session.lastQuestion ?? []);
    return {
      nextStep: session.step,
      outbound: this.composer.composeRetry(lastQuestion),
      expectsReply: true,
      isRetry: true,
    };
  }

  buildNoop(session: Readonly<LeadConversationSession>): StepTransition {
    return { nextStep: session.step, outbound: [], expectsReply: false };
  }
}
