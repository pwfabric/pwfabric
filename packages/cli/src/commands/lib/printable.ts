/**
 * Text from a server or a licence file is data: before it reaches the
 * terminal, C0 and C1 control characters (escape sequences included) are
 * replaced, so it cannot move the cursor, retitle the window or hide lines.
 */
// eslint-disable-next-line no-control-regex
const CONTROL = /[\u0000-\u001f\u007f-\u009f\u2028\u2029]/g

/** `value` with every control character replaced by U+FFFD. */
export function printable(value: unknown): string {
  return String(value).replace(CONTROL, '�')
}
