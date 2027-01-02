/// <reference types="vite/client" />
import { expect, it } from 'vitest';
import { fi } from './fi';

const sources = Object.values(
  import.meta.glob<string>(
    ['../**/*.{ts,tsx}', '!./*', '!../**/*.spec.{ts,tsx}'],
    { query: '?raw', import: 'default', eager: true }
  )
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
