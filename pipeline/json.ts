const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === "object" && value !== null && !Array.isArray(value);

/**
 * JSON for committing: the first `expand` levels of objects get one key per
 * line, everything below stays on its line. A change to one area then shows
 * as a one-line diff, without the file becoming a million lines long.
 * Key order is preserved, so callers must build objects in sorted order.
 */
export function stringify(value: unknown, expand = 2, indent = ""): string {
  if (expand > 0 && isRecord(value)) {
    const entries = Object.entries(value);
    if (entries.length === 0) return "{}";
    const inner = `${indent}  `;
    const lines = entries.map(
      ([key, child]) => `${inner}${JSON.stringify(key)}: ${stringify(child, expand - 1, inner)}`,
    );
    return `{\n${lines.join(",\n")}\n${indent}}`;
  }
  return JSON.stringify(value);
}

/** {@link stringify} plus a trailing newline, for writing to a file. */
export const toFile = (value: unknown, expand = 2) => `${stringify(value, expand)}\n`;
