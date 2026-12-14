import { BOGOTA_UTC_OFFSET_HOURS } from '../../lead-conversation/constants/lead-call-slots.constants';

const HOUR_MS = 60 * 60 * 1000;
const DAY_MS = 24 * HOUR_MS;

export type CallWindowInput = {
  readonly instant: Date;
  readonly windowStartHour: number;
  readonly windowEndHour: number;
};

/**
 * Moves an instant into the Bogota calling window `[startHour, endHour)`: unchanged when it is
 * already inside, otherwise the next window opening (today before it opens, tomorrow after it closes).
 */
export function resolveNextCallWindowStart(input: CallWindowInput): Date {
  const { instant, windowStartHour, windowEndHour } = input;
  const offsetMs = BOGOTA_UTC_OFFSET_HOURS * HOUR_MS;
  const wall = new Date(instant.getTime() + offsetMs);
  const wallHour = wall.getUTCHours() + wall.getUTCMinutes() / 60 + wall.getUTCSeconds() / 3600;
  if (wallHour >= windowStartHour && wallHour < windowEndHour) {
    return instant;
  }
  const wallMidnightMs = Date.UTC(wall.getUTCFullYear(), wall.getUTCMonth(), wall.getUTCDate());
  const dayOffsetMs = wallHour >= windowEndHour ? DAY_MS : 0;
  return new Date(wallMidnightMs + dayOffsetMs + windowStartHour * HOUR_MS - offsetMs);
}

/** True when the instant is inside the Bogota calling window. */
export function isInsideCallWindow(input: CallWindowInput): boolean {
  return resolveNextCallWindowStart(input).getTime() === input.instant.getTime();
}
