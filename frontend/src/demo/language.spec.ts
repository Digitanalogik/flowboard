import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import type { WorkflowState } from '../types';
import { inThisLanguage } from './columns';
import { rememberLanguage, savedLanguage, speak } from '../i18n/language';
import { load, save, STORAGE_KEY, translateColumns } from './storage';

beforeEach(() => localStorage.clear());
afterEach(() => {
  vi.restoreAllMocks();
  speak('en');
});

function browser(languages: string[], timeZone: string) {
  vi.spyOn(navigator, 'languages', 'get').mockReturnValue(languages);
  vi.spyOn(Intl.DateTimeFormat.prototype, 'resolvedOptions').mockReturnValue({
    timeZone,
  } as Intl.ResolvedDateTimeFormatOptions);
}

it.each([
  ['fi', ['en-GB', 'fi-FI'], 'Europe/Stockholm'],
  ['fi', ['en-US', 'en'], 'Europe/Helsinki'],
  ['en', ['sv-SE', 'en-US'], 'Europe/Stockholm'],
])('opens in %s when the browser speaks %j in %s', (first, languages, zone) => {
  browser(languages, zone);
  expect(savedLanguage()).toBe(first);
});

it('opens in the language that the person chose', () => {
  browser(['fi'], 'Europe/Helsinki');
  rememberLanguage('en');
  expect(savedLanguage()).toBe('en');
});

const names = () => load().states.map(state => state.name);

it('names the first columns in the language of the page', () => {
  speak('fi');
  expect(names()).toEqual(['To Do', 'Käynnissä', 'Testaus', 'Valmis']);

  const board = load();
  board.states[2].name = 'Odottaa';
  save(board);
  speak('en');
  translateColumns();
  // A name that a person wrote stays as it is.
  expect(names()).toEqual(['ToDo', 'In Progress', 'Odottaa', 'Done']);
});

it('names the columns of an old board once', () => {
  const board = load();
  expect(names()).toEqual(['ToDo', 'In Progress', 'Testing', 'Done']);
  // As an older page wrote it, without the mark that `save` leaves.
  localStorage.setItem(STORAGE_KEY, JSON.stringify(board));
  speak('fi');
  expect(names()).toEqual(['To Do', 'Käynnissä', 'Testaus', 'Valmis']);

  const changed = load();
  changed.states[3].name = 'Done';
  save(changed);
  expect(names()[3]).toBe('Done');
});

it('never gives two columns the same name', () => {
  speak('fi');
  const column = (name: string) => ({ name }) as WorkflowState;
  expect(
    inThisLanguage([column('Done'), column('valmis'), column('Testing')]).map(
      state => state.name
    )
  ).toEqual(['Done', 'valmis', 'Testaus']);
});
