/**
 * Meta Conversions API standard event names mappable on a CRM pipeline step.
 */
export const META_CAPI_STEP_EVENTS = [
  'Lead',
  'Contact',
  'Schedule',
  'Purchase',
] as const;

export type MetaCapiStepEvent = (typeof META_CAPI_STEP_EVENTS)[number];

/** Events that fire when a customer moves onto a mapped step. */
export const META_CAPI_STEP_CHANGE_EVENTS = [
  'Lead',
  'Contact',
  'Schedule',
] as const;

export type MetaCapiStepChangeEvent =
  (typeof META_CAPI_STEP_CHANGE_EVENTS)[number];

export function isMetaCapiStepChangeEvent(
  value: string,
): value is MetaCapiStepChangeEvent {
  return (META_CAPI_STEP_CHANGE_EVENTS as readonly string[]).includes(value);
}
