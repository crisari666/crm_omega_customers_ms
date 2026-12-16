import {
  Body,
  Controller,
  Get,
  Headers,
  Param,
  Post,
  UnauthorizedException,
} from '@nestjs/common';
import { BookLeadVoiceSlotDto } from './dto/book-lead-voice-slot.dto';
import { ContinueLeadVoiceDto } from './dto/continue-lead-voice.dto';
import { DeclineLeadVoiceDto } from './dto/decline-lead-voice.dto';
import { LeadVoiceBookingService } from './lead-voice-booking.service';

/**
 * Internal HTTP for crm_voice_agent tools during lead-voice calls.
 * Guarded by {@link CUSTOMERS_MS_INTERNAL_API_KEY} (falls back to OFFICE_BACK_INTERNAL_API_KEY).
 */
@Controller('internal/lead-voice')
export class LeadVoiceInternalController {
  constructor(private readonly bookingService: LeadVoiceBookingService) {}

  @Get('sessions/:sessionId/slots')
  async listSlots(
    @Headers('x-internal-key') key: string | string[] | undefined,
    @Param('sessionId') sessionId: string,
  ): Promise<{ readonly slots: ReadonlyArray<{ scheduledAt: string; label: string }> }> {
    this.assertInternalKey(key);
    const slots = await this.bookingService.executeListSlots(sessionId);
    return { slots };
  }

  @Post('sessions/:sessionId/book')
  async bookSlot(
    @Headers('x-internal-key') key: string | string[] | undefined,
    @Param('sessionId') sessionId: string,
    @Body() body: BookLeadVoiceSlotDto,
  ): Promise<{ readonly success: boolean; readonly scheduledAt?: string; readonly message: string }> {
    this.assertInternalKey(key);
    return this.bookingService.executeBook({
      sessionId,
      flowId: body.flowId,
      scheduledAt: body.scheduledAt,
    });
  }

  @Post('sessions/:sessionId/decline')
  async decline(
    @Headers('x-internal-key') key: string | string[] | undefined,
    @Param('sessionId') sessionId: string,
    @Body() body: DeclineLeadVoiceDto,
  ): Promise<{ readonly success: boolean; readonly message: string }> {
    this.assertInternalKey(key);
    return this.bookingService.executeDecline({
      sessionId,
      flowId: body.flowId,
      reason: body.reason,
    });
  }

  @Post('sessions/:sessionId/continue-whatsapp')
  async continueOnWhatsapp(
    @Headers('x-internal-key') key: string | string[] | undefined,
    @Param('sessionId') sessionId: string,
    @Body() body: ContinueLeadVoiceDto,
  ): Promise<{ readonly success: boolean; readonly message: string }> {
    this.assertInternalKey(key);
    return this.bookingService.executeContinueOnWhatsapp({
      sessionId,
      flowId: body.flowId,
    });
  }

  private assertInternalKey(key: string | string[] | undefined): void {
    const expected =
      (process.env.CUSTOMERS_MS_INTERNAL_API_KEY ?? '').trim() ||
      (process.env.OFFICE_BACK_INTERNAL_API_KEY ?? '').trim();
    const raw = Array.isArray(key) ? (key[0] ?? '') : (key ?? '');
    if (expected === '' || raw !== expected) {
      throw new UnauthorizedException();
    }
  }
}
