import { Injectable, Logger, ServiceUnavailableException } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';

export type StartLeadVoiceOutboundInput = {
  readonly flowId: string;
  readonly customerId: string;
  readonly phoneNumber: string;
  readonly customerName: string;
  readonly voiceAgentPrompt: string;
};

export type StartLeadVoiceOutboundResult = {
  readonly success: boolean;
  readonly fromNumber?: string;
  readonly error?: string;
  /** `no_capacity` = every Twilio voice_agent number is leased (HTTP 503); retry later. */
  readonly reason?: 'no_capacity';
};

/**
 * Calls omega_office_back internal voice start (Twilio VoiceAgent pool lease + RMQ trigger).
 */
@Injectable()
export class LeadVoiceOfficeClientService {
  private readonly logger = new Logger(LeadVoiceOfficeClientService.name);

  constructor(private readonly configService: ConfigService) {}

  async executeStartOutboundCall(
    input: StartLeadVoiceOutboundInput,
  ): Promise<StartLeadVoiceOutboundResult> {
    const baseUrl = this.configService.get<string>('officeBackInternal.baseUrl')?.trim() ?? '';
    const apiKey = this.configService.get<string>('officeBackInternal.apiKey')?.trim() ?? '';
    if (baseUrl.length === 0 || apiKey.length === 0) {
      this.logger.error('officeBackInternal baseUrl/apiKey missing; cannot start lead voice call');
      throw new ServiceUnavailableException('Office back internal voice is not configured');
    }
    const url = `${baseUrl.replace(/\/$/, '')}/internal/voice/start-outbound-call`;
    const response = await fetch(url, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'X-Internal-Key': apiKey,
      },
      body: JSON.stringify({
        flowId: input.flowId,
        customerId: input.customerId,
        phoneNumber: input.phoneNumber,
        customerName: input.customerName,
        voiceAgentPrompt: input.voiceAgentPrompt,
        leadVoice: true,
      }),
    });
    if (response.status === 503) {
      const body = (await response.json().catch(() => ({}))) as { message?: string };
      return {
        success: false,
        error: body.message ?? 'No free Twilio voice number',
        reason: 'no_capacity',
      };
    }
    if (!response.ok) {
      const text = await response.text().catch(() => '');
      this.logger.error(`start-outbound-call failed status=${response.status} body=${text}`);
      return { success: false, error: `office_back HTTP ${response.status}` };
    }
    const body = (await response.json()) as {
      success?: boolean;
      fromNumber?: string;
      error?: string;
    };
    return {
      success: body.success === true,
      fromNumber: body.fromNumber,
      error: body.error,
    };
  }
}
