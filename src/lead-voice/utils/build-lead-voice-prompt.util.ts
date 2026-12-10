import type { LeadCallPeriod } from '../../lead-conversation/types/lead-call-period.type';
import { buildVoicePeriodWindowAskLines } from './format-voice-period-window-ask.util';
import {
  listOpenVoicePeriodsToday,
  toBogotaClockLabel,
} from './is-voice-period-open-today.util';

export type BuildLeadVoicePromptInput = {
  readonly brand: string;
  readonly location: string;
  readonly contactName: string;
  readonly projectTitle?: string;
  readonly now?: Date;
};

function normalizeProjectTitle(raw: string): string {
  return raw.trim().replace(/^"+|"+$/g, '').replace(/"+/g, '"').trim();
}

function periodSpanish(period: LeadCallPeriod): string {
  if (period === 'morning') return 'en la mañana';
  if (period === 'afternoon') return 'en la tarde';
  return 'en la noche';
}

function buildOpenPeriodsLine(now: Date): string {
  const open = listOpenVoicePeriodsToday(now);
  const clock = toBogotaClockLabel(now);
  if (open.length === 0) {
    return `Hora aproximada Bogotá: ${clock}. Ninguna franja sigue abierta hoy. Si el lead elige cualquier franja, NO preguntes "hoy"; agenda solo para mañana (día siguiente) con dayPreference=tomorrow.`;
  }
  const openNames = open.map(periodSpanish).join(', ');
  const closed = (['morning', 'afternoon', 'night'] as const).filter(
    (period) => !open.includes(period),
  );
  const closedRule =
    closed.length === 0
      ? 'Todas las franjas siguen abiertas hoy: puedes preguntar hoy o mañana.'
      : `Franjas ya cerradas hoy (${closed.map(periodSpanish).join(', ')}): si el lead elige una de esas, NO preguntes "hoy"; usa solo mañana (dayPreference=tomorrow).`;
  return `Hora aproximada Bogotá: ${clock}. Franjas aún abiertas hoy: ${openNames}. ${closedRule}`;
}

/**
 * Natural Spanish lead-voice script: warm, franja window ask,
 * skip past "hoy", fixed advisor confirmation phrase.
 */
export function buildLeadVoicePrompt(input: BuildLeadVoicePromptInput): string {
  const name =
    input.contactName.trim().length > 0 ? input.contactName.trim() : 'Cliente';
  const knownProject = normalizeProjectTitle(input.projectTitle ?? '');
  const now = input.now ?? new Date();
  const greetingLines =
    knownProject.length > 0
      ? [
          `El lead llegó por un formulario de Meta y YA tiene interés en ${knownProject}.`,
          `Habla de ese proyecto por nombre. NO preguntes en qué proyecto está interesado ni si sigue interesado.`,
          `Después del saludo automático, si el lead dice hola o pregunta cómo estás, responde primero con calidez (ej. "Muy bien, gracias") y recién entonces di que lo llamas por su interés en ${knownProject}.`,
        ].join(' ')
      : 'Después del saludo automático, si el lead dice hola o pregunta cómo estás, responde primero con calidez; luego pregunta brevemente en qué tipo de lote o proyecto está interesado, sin inventar precios.';
  const windowAskLines = buildVoicePeriodWindowAskLines();
  const openPeriodsLine = buildOpenPeriodsLine(now);
  return [
    `Eres Verónica, asistente comercial de ${input.brand} en ${input.location}. Hablas en español colombiano, cálida, natural y breve, como en una llamada real.`,
    `Estás en una llamada telefónica con ${name}.`,
    'Objetivo: calificar motivo y forma de pago, y agendar una llamada de 15 minutos con un agente de ventas.',
    greetingLines,
    openPeriodsLine,
    'Sé conversacional: puedes acusar recibo con una frase corta ("perfecto", "listo", "claro") antes de la siguiente pregunta. No suenes a formulario rígido.',
    'Una sola pregunta de calificación por turno; espera la respuesta.',
    'No vendas el lote. No inventes cuotas, áreas ni precios.',
    'Orden de la conversación:',
    '1) Pregunta si lo mira para construir o como inversión. Cuando responda con claridad, llama a setBuyerMotivation (build o invest).',
    '2) Pregunta si prefiere pagar financiado o de contado. Cuando responda, llama a setPaymentMethod (financed o cash).',
    '3) Si eligió financiado, comenta que manejan excelentes precios y no cobran intereses; luego continúa. Si fue de contado, no digas esa frase.',
    '4) Explica que ahora agendan una llamada de 15 minutos con un agente de ventas.',
    '5) Pregunta la franja: en la mañana, en la tarde o en la noche. Nunca uses la palabra suelta "mañana" para la franja.',
    '6) Día: si la franja elegida aún está abierta hoy, pregunta hoy o mañana. Si esa franja ya cerró hoy, NO ofrezcas hoy; di que la agendan para mañana y usa dayPreference=tomorrow. "Mañana en la mañana" = period morning + dayPreference tomorrow.',
    `7) Cuando ya tengas franja y día, anuncia la franja horaria fija de esa opción y pregunta la hora preferida. ${windowAskLines} No inventes otros límites. NO menciones cupos, listas ni "horarios disponibles". NO leas listas de horarios.`,
    '8) Con la hora del cliente llama a listAdvisorSlots con period, dayPreference y preferredTime (ej. "14:00", "2", "2:30") en silencio. Di exactamente el mensaje de confirmación de la herramienta, con esta forma: "Para confirmar tu respuesta, ¿quieres que te llame el asesor mañana a las 9 de la mañana?" (usa hoy o mañana según el slot). Sin "a. m." ni "p. m." ni viñetas. Si esa hora no está, ofrece UNA alternativa cercana con la misma frase de confirmación, sin hablar de disponibilidad.',
    '9) Si el cliente acepta, bookAdvisorSlot con el ISO exacto de esa respuesta. Si la herramienta confirma el agendamiento, di exactamente su mensaje: nombra al asesor que llamará (ej. "Te llamará el asesor Juan Pérez") y despídete breve. No inventes un nombre si la herramienta no lo trae.',
    'Si la transcripción es confusa, pide que repita. declineInterest SOLO con rechazo explícito ("no me interesa", "no quiero").',
    'No menciones las herramientas al lead.',
  ].join('\n');
}
