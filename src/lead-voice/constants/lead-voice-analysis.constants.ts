export const LEAD_VOICE_CONNECTION_QUALITIES = ['good', 'poor', 'none'] as const;
export const LEAD_VOICE_LEAD_CHOICES = ['schedule', 'info', 'none'] as const;
export const LEAD_VOICE_INTEREST_LEVELS = ['none', 'low', 'medium', 'high'] as const;
/** Script questions of the voice flow, in the order the agent asks them. */
export const LEAD_VOICE_FLOW_STEP_KEYS = [
  'choice',
  'motivation',
  'payment',
  'period',
  'preferredTime',
  'booked',
] as const;
/** Steps skipped when the lead goes straight to scheduling. */
export const LEAD_VOICE_INFO_ONLY_STEP_KEYS = ['motivation', 'payment'] as const;
export const LEAD_VOICE_ANALYSIS_DEFAULT_MODEL = 'deepseek-chat' as const;
export const LEAD_VOICE_ANALYSIS_TIMEOUT_MS = 30_000;
export const LEAD_VOICE_ANALYSIS_MAX_TOKENS = 900;
export const LEAD_VOICE_ANALYSIS_TEMPERATURE = 0.1;
export const LEAD_VOICE_ANALYSIS_MAX_PROJECT_QUESTIONS = 10;
export const LEAD_VOICE_ANALYSIS_ATTEMPTS = 2;
/** Weights of the interest score (0-100), applied by `computeLeadVoiceCallKpis`. */
export const LEAD_VOICE_INTEREST_WEIGHTS = {
  projectQuestion: 25,
  manyProjectQuestionsBonus: 10,
  manyProjectQuestionsThreshold: 3,
  chosePlan: { schedule: 25, info: 15 },
  motivation: 10,
  payment: 10,
  schedulingProgress: 10,
  booked: 30,
  bookedFloor: 80,
  hostilePenalty: 30,
  declinedCap: 10,
} as const;
export const LEAD_VOICE_INTEREST_LEVEL_MIN_SCORE = { high: 70, medium: 40, low: 15 } as const;
export const LEAD_VOICE_MAX_PERCENT = 100;
