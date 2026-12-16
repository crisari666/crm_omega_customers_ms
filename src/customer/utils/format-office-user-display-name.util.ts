import type { OfficeUserDisplayName } from '../types/office-user-display-name.type';

/** Builds a display name from office user fields; empty when both parts are blank. */
export function formatOfficeUserDisplayName(
  user: Pick<OfficeUserDisplayName, 'name' | 'lastName'>,
): string {
  return `${user.name} ${user.lastName}`.trim();
}
