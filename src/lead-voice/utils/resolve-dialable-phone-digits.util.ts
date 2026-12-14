import { isSendableLeadPhone } from '../../lead-conversation/utils/lead-identity-key.util';

/** Customer phone digits when long enough, else the session WhatsApp id when it is a real number. */
export function resolveDialablePhoneDigits(input: {
  readonly customerPhone?: string;
  readonly sessionWaId: string;
}): string | null {
  const fromCustomer = (input.customerPhone ?? '').replace(/\D/g, '');
  if (fromCustomer.length >= 7) {
    return fromCustomer;
  }
  const waId = input.sessionWaId.trim();
  return isSendableLeadPhone(waId) ? waId : null;
}
