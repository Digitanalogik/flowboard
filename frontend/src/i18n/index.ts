import type { fi } from './fi';

/**
 * Every text of the interface goes through `t`, and its English form is the
 * key. The type accepts only the texts that `fi.ts` has, so a text without a
 * Finnish form stops the build. Only `src/demo` loads that file: the server
 * version speaks English.
 *
 * A word after `|` keeps two meanings of one English text apart and is not
 * shown, as in `Archive|verb`.
 */
type Text = keyof typeof fi;

type TextWithGaps = Extract<Text, `${string}{${string}}${string}`>;
/** The names in braces, such as `name` in `Delete {name}?`. */
type Gaps<Form extends string> =
  Form extends `${string}{${infer Name}}${infer Rest}`
    ? Name | Gaps<Rest>
    : never;
type Value = string | number;

let messages: Partial<Record<Text, string>> = {};
let ownLocale: string | undefined;

/** Nothing redraws by itself, so the caller has to draw the page again. */
export function setLanguage(
  nextMessages: typeof messages,
  nextLocale: string
): void {
  messages = nextMessages;
  ownLocale = nextLocale;
}

/** For dates and alphabetical order. Undefined follows the browser. */
export function locale(): string | undefined {
  return ownLocale;
}

function fill(text: Text, values: Record<string, Value> = {}): string {
  return (messages[text] ?? text.split('|')[0]).replace(
    /\{(\w+)\}/g,
    (gap, name: string) => String(values[name] ?? gap)
  );
}

export function t(text: Exclude<Text, TextWithGaps>): string;
export function t<Form extends TextWithGaps>(
  text: Form,
  values: Record<Gaps<Form>, Value>
): string;
export function t(text: Text, values?: Record<string, Value>): string {
  return fill(text, values);
}

/** One text for 1 and another for every other amount, both with `{count}`. */
export function tCount(count: number, one: Text, many: Text): string {
  return fill(count === 1 ? one : many, { count });
}
