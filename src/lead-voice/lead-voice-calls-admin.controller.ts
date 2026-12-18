import { Controller, DefaultValuePipe, Get, Param, ParseIntPipe, Post, Query } from '@nestjs/common';
import { ParseHexObjectIdPipe } from '../core/pipes/parse-hex-object-id.pipe';
import { LeadVoiceCallsQueryDto } from './dto/lead-voice-calls-query.dto';
import { LeadVoiceCallsAdminService } from './lead-voice-calls-admin.service';
import type { LeadVoiceAnalyzePendingResult } from './types/lead-voice-analyze-pending-result.type';
import type { LeadVoiceCallDetail } from './types/lead-voice-call-detail.type';
import type { LeadVoiceCallGroupsPage } from './types/lead-voice-call-groups-page.type';
import type { LeadVoiceCallTranscript } from './types/lead-voice-call-transcript.type';
import type { LeadVoiceCallsPage } from './types/lead-voice-calls-page.type';
import type { LeadVoiceCallsSummary } from './types/lead-voice-calls-summary.type';
import type { LeadVoiceSessionDrawer } from './types/lead-voice-session-drawer.type';

const DEFAULT_ANALYZE_PENDING_LIMIT = 25;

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

  /** Latest dial + identity for a session; used by the leads inbox drawer. */
  @Get('by-session/:sessionId')
  getSessionDrawer(
    @Param('sessionId', ParseHexObjectIdPipe) sessionId: string,
  ): Promise<LeadVoiceSessionDrawer> {
    return this.adminService.getSessionDrawer(sessionId);
  }

  @Get(':callId')
  getCallDetail(@Param('callId', ParseHexObjectIdPipe) callId: string): Promise<LeadVoiceCallDetail> {
    return this.adminService.getCallDetail(callId);
  }

  @Get(':callId/transcript')
  getCallTranscript(@Param('callId', ParseHexObjectIdPipe) callId: string): Promise<LeadVoiceCallTranscript> {
    return this.adminService.getCallTranscript(callId);
  }

  /** Back-fill of old calls without analysis (`limit` newest, default 25); never re-dials. */
  @Post('analyze-pending')
  analyzePending(
    @Query('limit', new DefaultValuePipe(DEFAULT_ANALYZE_PENDING_LIMIT), ParseIntPipe) limit: number,
  ): Promise<LeadVoiceAnalyzePendingResult> {
    return this.adminService.executeAnalyzePending(limit);
  }

  /** (Re)runs the DeepSeek analysis of the call; never re-dials the lead. */
  @Post(':callId/analyze')
  analyzeCall(@Param('callId', ParseHexObjectIdPipe) callId: string): Promise<LeadVoiceCallDetail> {
    return this.adminService.executeAnalyzeCall(callId);
  }
}
