/** Returns the later of two optional dates. */
export function resolveLaterDate(left?: Date, right?: Date): Date | undefined {
  if (left == null) return right;
  if (right == null) return left;
  return new Date(left).getTime() >= new Date(right).getTime() ? left : right;
}
