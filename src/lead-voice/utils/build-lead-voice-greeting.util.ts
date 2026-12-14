export type BuildLeadVoiceGreetingInput = {
  readonly brand: string;
  readonly contactName: string;
};

/** First sentence the agent speaks; the brand is the "Título de la marca" of the CRM branding page. */
export function buildLeadVoiceGreeting(input: BuildLeadVoiceGreetingInput): string {
  const brand = input.brand.trim();
  const contactName = input.contactName.trim();
  const intro = brand.length > 0 ? `Habla Verónica, asistente comercial de ${brand}.` : 'Habla Verónica, asistente comercial.';
  return contactName.length > 0 ? `¡Hola, ${contactName}! ${intro}` : `¡Hola! ${intro}`;
}
