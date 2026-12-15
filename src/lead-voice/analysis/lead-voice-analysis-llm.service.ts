import { Injectable, Logger } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import OpenAI from 'openai';
import {
  LEAD_VOICE_ANALYSIS_ATTEMPTS,
  LEAD_VOICE_ANALYSIS_DEFAULT_MODEL,
  LEAD_VOICE_ANALYSIS_MAX_TOKENS,
  LEAD_VOICE_ANALYSIS_TEMPERATURE,
  LEAD_VOICE_ANALYSIS_TIMEOUT_MS,
} from '../constants/lead-voice-analysis.constants';
import type { LeadVoiceCallSignals } from '../types/lead-voice-call-signals.type';
import {
  buildLeadVoiceAnalysisPrompt,
  type LeadVoiceTranscriptLine,
} from './utils/build-lead-voice-analysis-prompt.util';
import { parseLeadVoiceCallSignals } from './utils/parse-lead-voice-call-signals.util';

export type LeadVoiceSignalsResult = {
  readonly signals: LeadVoiceCallSignals;
  readonly model: string;
};

/** DeepSeek client that turns a voice call transcript into structured signals (JSON mode). */
@Injectable()
export class LeadVoiceAnalysisLlmService {
  private readonly logger = new Logger(LeadVoiceAnalysisLlmService.name);
  private client: OpenAI | null = null;

  constructor(private readonly configService: ConfigService) {}

  /** Signals of the transcript; throws when the API key is missing or no attempt returned valid JSON. */
  async executeExtractSignals(lines: readonly LeadVoiceTranscriptLine[]): Promise<LeadVoiceSignalsResult> {
    const model = this.resolveModel();
    const prompt = buildLeadVoiceAnalysisPrompt(lines);
    for (let attempt = 1; attempt <= LEAD_VOICE_ANALYSIS_ATTEMPTS; attempt += 1) {
      const content = await this.requestCompletion({ model, ...prompt });
      const signals = content === null ? null : parseLeadVoiceCallSignals(content);
      if (signals !== null) return { signals, model };
      this.logger.warn(`Voice analysis attempt ${attempt}/${LEAD_VOICE_ANALYSIS_ATTEMPTS} returned no valid json`);
    }
    throw new Error('Voice call analysis returned no valid json');
  }

  private async requestCompletion(input: { model: string; system: string; user: string }): Promise<string | null> {
    const completion = await this.getClient().chat.completions.create({
      model: input.model,
      messages: [
        { role: 'system', content: input.system },
        { role: 'user', content: input.user },
      ],
      temperature: LEAD_VOICE_ANALYSIS_TEMPERATURE,
      max_tokens: LEAD_VOICE_ANALYSIS_MAX_TOKENS,
      response_format: { type: 'json_object' },
    });
    const content = completion.choices[0]?.message?.content ?? '';
    return content.trim().length > 0 ? content : null;
  }

  private resolveModel(): string {
    return (
      this.configService.get<string>('LEAD_VOICE_ANALYSIS_LLM_MODEL')?.trim() || LEAD_VOICE_ANALYSIS_DEFAULT_MODEL
    );
  }

  private getClient(): OpenAI {
    if (this.client !== null) return this.client;
    const apiKey = this.configService.get<string>('deepseek.apiKey', '').trim();
    if (apiKey.length === 0) throw new Error('DEEPSEEK_API_KEY is not configured');
    const baseURL = this.configService.get<string>('deepseek.baseUrl', 'https://api.deepseek.com').trim();
    this.client = new OpenAI({ apiKey, baseURL, timeout: LEAD_VOICE_ANALYSIS_TIMEOUT_MS });
    return this.client;
  }
}
