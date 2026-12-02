/** A value written into an inline page script, as data: JSON, with `<` written as `\u003c`. */
export function embedJson(value: unknown): string {
  return (JSON.stringify(value) ?? 'null').replace(/</g, '\\u003c');
}
