// Control characters except tab (U+0009) and newline (U+000A), plus the BMP private-use area (§6.4).
// eslint-disable-next-line no-control-regex -- matching control characters is the purpose
const UNSAFE_CHARS = /[\u0000-\u0008\u000B-\u001F\uE000-\uF8FF]/g;

/**
 * Makes note text safe for Docs and stable for `contentHash`: `\r\n`/`\r` → `\n`, unsafe characters removed.
 * Surrogate pairs (emoji) are untouched because the pattern never matches U+D800–U+DFFF.
 */
export function sanitize(text: string): string {
  return text.replace(/\r\n?/g, '\n').replace(UNSAFE_CHARS, '');
}
