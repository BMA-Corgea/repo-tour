/** A value written into an inline page script, as data: JSON, with `<` as `<`. */
export function embedJson(value: unknown): string {
  return JSON.stringify(value).replace(/</g, '\\u003c');
}
