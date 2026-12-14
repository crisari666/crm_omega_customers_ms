import type { LeadTemplateRef } from '../../lead-conversation/types/lead-template-ref.type';
import { extractTemplateVariables } from './extract-template-variables.util';

/** Template body variables that have no binding yet. */
export function findUnboundTemplateVariables(template: LeadTemplateRef): string[] {
  return extractTemplateVariables(template.bodyText).filter(
    (variable) => !template.bindings.some((binding) => binding.variable === variable),
  );
}
