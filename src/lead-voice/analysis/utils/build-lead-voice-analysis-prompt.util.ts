export type LeadVoiceTranscriptLine = {
  readonly direction: 'inbound' | 'outbound';
  readonly body: string;
};

export type LeadVoiceAnalysisPrompt = {
  readonly system: string;
  readonly user: string;
};

const SYSTEM_PROMPT = [
  'Eres un auditor de llamadas de ventas de lotes. Analizas la transcripción de una llamada en español entre "Agente" (asistente de voz IA llamada Verónica) y "Lead" (el cliente).',
  'Guion del agente: 1) saludo y motivo de la llamada, 2) pregunta si el lead prefiere agendar una llamada de 15 min con un asesor o recibir más información, 3) si pide información: motivo de compra (construir o invertir), 4) forma de pago (financiado o de contado), 5) franja del día (mañana, tarde, noche), 6) hora preferida y confirmación, 7) agenda la cita.',
  'Devuelve SOLO un objeto json válido, sin markdown, con estos campos:',
  '- connection: "good" si el lead pudo conversar; "poor" si el lead no escuchó o no entendió al agente (repite "aló", "hello", "¿me escucha?", responde cosas sin sentido) o el agente respondió varias veces "no entiendo"; "none" si el lead no habló.',
  '- connectionReason: una frase corta en español que justifique connection.',
  '- projectQuestions: lista de preguntas literales del lead sobre el proyecto (precio, ubicación, tamaño, financiación, servicios, escrituras). Solo preguntas reales del lead, no del agente. Lista vacía si no hubo.',
  '- leadChoice: "schedule" si eligió agendar con un asesor, "info" si pidió más información, "none" si no eligió.',
  '- steps: objeto con las claves choice, motivation, payment, period, preferredTime, booked. Cada una con asked (el agente hizo esa pregunta) y answered (el lead la respondió con un dato válido).',
  '- declined: true solo si el lead rechazó explícitamente ("no me interesa", "no quiero").',
  '- hostile: true si el lead fue grosero o molesto.',
  '- whatsappRequested: true si el lead pidió recibir la información por WhatsApp, dijo que no puede hablar ahora o no logra seguir la llamada.',
  'No inventes datos: si algo no aparece en la transcripción, usa false, "none" o lista vacía.',
  'EXAMPLE JSON OUTPUT:',
  '{"connection":"good","connectionReason":"El lead respondió con normalidad.","projectQuestions":["¿Cuánto cuesta el lote más pequeño?"],"leadChoice":"info","steps":{"choice":{"asked":true,"answered":true},"motivation":{"asked":true,"answered":true},"payment":{"asked":true,"answered":false},"period":{"asked":false,"answered":false},"preferredTime":{"asked":false,"answered":false},"booked":{"asked":false,"answered":false}},"declined":false,"hostile":false,"whatsappRequested":false}',
].join('\n');

const toSpeaker = (direction: LeadVoiceTranscriptLine['direction']): string =>
  direction === 'inbound' ? 'Lead' : 'Agente';

/** Chat messages for the DeepSeek call-analysis request (the word "json" is required by `json_object` mode). */
export function buildLeadVoiceAnalysisPrompt(lines: readonly LeadVoiceTranscriptLine[]): LeadVoiceAnalysisPrompt {
  const transcript = lines.map((line) => `${toSpeaker(line.direction)}: ${line.body.trim()}`).join('\n');
  return {
    system: SYSTEM_PROMPT,
    user: `Transcripción de la llamada:\n${transcript}\n\nResponde únicamente con el json.`,
  };
}
