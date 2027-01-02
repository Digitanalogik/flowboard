/// <reference types="vite/client" />
import { describe, expect, it } from 'vitest';
import { fi } from './fi';
import { fiServer } from './fiServer';
import { setLanguage, tServer } from './index';

const sources = Object.values(
  import.meta.glob<string>(
    ['../**/*.{ts,tsx}', '!./*', '!../**/*.spec.{ts,tsx}'],
    { query: '?raw', import: 'default', eager: true }
  )
).join('\n');

const backend = Object.values(
  import.meta.glob<string>('../../../backend/src/**/*.ts', {
    query: '?raw',
    import: 'default',
    eager: true,
  })
).join('\n');

const gaps = (text: string) => (text.match(/\{\w+\}/g) ?? []).sort();

it('has the same gaps to fill in both languages', () => {
  for (const [english, finnish] of Object.entries(fi))
    expect(gaps(finnish), english).toEqual(gaps(english));
});

it('has no text that the interface does not use', () => {
  expect(
    Object.keys(fi).filter(english => !sources.includes(`'${english}'`))
  ).toEqual([]);
});

describe('the answers of the backend', () => {
  // What a person cannot cause in the app, or a part of a longer text.
  const SKIPPED = [
    'Forbidden',
    'Invalid prompt',
    'Invalid returnTo',
    'assigneeId must be a UUID or unassigned',
    'stateId must be a valid UUID',
    'Conflicting moveTasksToStateId in query and body',
    'Send the body as JSON, with Content-Type: application/json.',
    'Two rows in {max} have the same id',
    'Export the board first, and send its X-Board-Revision.',
  ];
  const messages = [
    ...backend.matchAll(/new \w+Exception\(\s*(?:'([^']+)'|`([^`]+)`)/g),
  ]
    .map(([, plain, template]) => plain ?? template)
    .filter(text => !text.includes('ADD_TO_SETTING'))
    .map(text => text.replace(/\$\{\w+\}/, '{max}'));
  const known = { ...fi, ...fiServer };

  it('all have a Finnish form', () => {
    expect(messages.length).toBeGreaterThan(25);
    expect(
      messages.filter(text => !(text in known) && !SKIPPED.includes(text))
    ).toEqual([]);
  });

  it('come out in Finnish with their limit, and unknown ones as they are', () => {
    setLanguage(fi, 'fi', fiServer);
    expect(
      tServer('A workflow state cannot hold more than 1000 active tasks')
    ).toBe('Yhteen tilaan mahtuu enintään 1000 aktiivista tehtävää');
    expect(tServer('The database is busy; please retry')).toBe(
      'Tietokanta on varattu. Yritä uudelleen.'
    );
    expect(tServer('title must be a string')).toBe('title must be a string');
    expect(tServer('constructor')).toBe('constructor');
    setLanguage({}, 'en');
    expect(tServer('Task not found')).toBe('Task not found');
  });
});
