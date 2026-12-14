import { CUSTOMER_SERVICE_WINDOW_MS } from '../constants/lead-conversation.constants';

/** True when the last customer inbound is newer than Meta's 24h free-form window. */
export function isInsideCustomerServiceWindow(lastInboundAt?: Date, now: Date = new Date()): boolean {
  if (lastInboundAt == null) return false;
  return now.getTime() - new Date(lastInboundAt).getTime() < CUSTOMER_SERVICE_WINDOW_MS;
}
