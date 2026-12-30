/**
 * BL-15 / AUD-12: a task is overdue when its `YYYY-MM-DD` due date is
 * strictly earlier than the viewer's local calendar date and its state
 * is not a completion state. Local date getters keep the comparison on
 * the viewer's day boundary instead of UTC's.
 */
export function isTaskOverdue(
  dueDate: string | null,
  isCompletionState: boolean,
  now: Date
): boolean {
  if (!dueDate || isCompletionState) {
    return false;
  }
  const year = String(now.getFullYear()).padStart(4, '0');
  const month = String(now.getMonth() + 1).padStart(2, '0');
  const day = String(now.getDate()).padStart(2, '0');
  return dueDate < `${year}-${month}-${day}`;
}
