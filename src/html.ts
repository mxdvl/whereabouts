/**
 * A tiny HTML templating helper. Every interpolated value is escaped unless it
 * was explicitly wrapped in `raw()`. Only trusted markup (our own SVG) is raw.
 */
const TRUSTED = Symbol("trusted markup");

export type Html = Readonly<{ [TRUSTED]: true; text: string }>;

const ESCAPES: Readonly<Record<string, string>> = { "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" };

export const escape = (value: string): string => value.replace(/[&<>"']/g, (c) => ESCAPES[c]!);

/** Mark a string as trusted markup. Never pass user input. */
export const raw = (text: string): Html => ({ [TRUSTED]: true, text });

const isHtml = (value: unknown): value is Html => typeof value === "object" && value !== null && TRUSTED in value;

type Value = Html | string | number | null | undefined | false | readonly Value[];

function render(value: Value): string {
  if (value === null || value === undefined || value === false) return "";
  if (isHtml(value)) return value.text;
  if (Array.isArray(value)) return value.map(render).join("");
  return escape(String(value));
}

/** Tagged template: values are escaped, arrays are joined, `html` results nest unescaped. */
export function html(strings: TemplateStringsArray, ...values: readonly Value[]): Html {
  return raw(strings.reduce((out, chunk, i) => out + chunk + (i < values.length ? render(values[i]!) : ""), ""));
}

export const toString = (value: Html): string => value.text;
