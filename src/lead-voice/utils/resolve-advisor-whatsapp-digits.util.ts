import type { VentorAssignmentCandidate } from '../../customer/types/ventor-assignment-candidate.type';

/** Digits of the advisor WhatsApp number: `phone`, else `phoneJob`; empty when none. */
export function resolveAdvisorWhatsappDigits(ventor?: VentorAssignmentCandidate): string {
  if (ventor == null) return '';
  const cell = ventor.phone.replace(/\D/g, '');
  if (cell.length > 0) return cell;
  return ventor.phoneJob.replace(/\D/g, '');
}
