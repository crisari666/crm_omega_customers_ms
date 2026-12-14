import { Controller, Get, Param, Query } from '@nestjs/common';
import { ParseHexObjectIdPipe } from '../core/pipes/parse-hex-object-id.pipe';
import { LeadVoiceCallsQueryDto } from './dto/lead-voice-calls-query.dto';
import { LeadVoiceCallsAdminService } from './lead-voice-calls-admin.service';
import type { LeadVoiceCallDetail } from './types/lead-voice-call-detail.type';
import type { LeadVoiceCallGroupsPage } from './types/lead-voice-call-groups-page.type';
import type { LeadVoiceCallTranscript } from './types/lead-voice-call-transcript.type';
import type { LeadVoiceCallsPage } from './types/lead-voice-calls-page.type';
import type { LeadVoiceCallsSummary } from './types/lead-voice-calls-summary.type';

/**
 * CRM admin audit of AI voice calls to leads (JWT via TokenJwtMiddleware on `/admin/customer`).
 * The `/calls` segment keeps `GET admin/customer/:customerId` from capturing these routes.
 */
@Controller('admin/customer/lead-voice-calls/calls')
export class LeadVoiceCallsAdminController {
  constructor(private readonly adminService: LeadVoiceCallsAdminService) {}

  /** Flat attempts, or one row per lead when `groupBy=lead`. */
  @Get()
  listCalls(@Query() query: LeadVoiceCallsQueryDto): Promise<LeadVoiceCallsPage | LeadVoiceCallGroupsPage> {
    return query.groupBy === 'lead'
      ? this.adminService.listCallsGroupedByLead(query)
      : this.adminService.listCalls(query);
  }

  /** Must stay before `:callId` routes. */
  @Get('summary')
  getSummary(@Query() query: LeadVoiceCallsQueryDto): Promise<LeadVoiceCallsSummary> {
    return this.adminService.getSummary(query);
  }

  @Get(':callId')
  getCallDetail(@Param('callId', ParseHexObjectIdPipe) callId: string): Promise<LeadVoiceCallDetail> {
    return this.adminService.getCallDetail(callId);
  }

  @Get(':callId/transcript')
  getCallTranscript(@Param('callId', ParseHexObjectIdPipe) callId: string): Promise<LeadVoiceCallTranscript> {
    return this.adminService.getCallTranscript(callId);
  }
}
