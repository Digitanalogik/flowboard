import { inThisLanguage } from './columns';
import type { DemoData } from './storage';

const NEW_COLORS = new Map([
  ['#64748b', '#6b7280'],
  ['#3b82f6', '#f59e0b'],
  ['#a855f7', '#c47a45'],
]);

/**
 * The colours and the language of Todoviestin for the columns that the page
 * itself made. Only for a board without the mark `look`, so a person can still
 * choose an old one afterwards.
 */
export function inNewLook(data: DemoData): DemoData {
  return {
    ...data,
    states: inThisLanguage(data.states).map(state => ({
      ...state,
      color: NEW_COLORS.get(state.color) ?? state.color,
    })),
  };
}
