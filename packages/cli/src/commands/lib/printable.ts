/**
 * Text from a server, a licence file, a pack or an app is data: before it reaches the
 * terminal, C0 and C1 control characters (escape sequences included) are
 * replaced, so it cannot move the cursor, retitle the window or hide lines.
 */
// eslint-disable-next-line no-control-regex
const CONTROL = /[\u0000-\u001f\u007f-\u009f\u2028\u2029]/g

/** `value` with every control character replaced by U+FFFD. */
export function printable(value: unknown): string {
  return String(value).replace(CONTROL, '�')
}

/**
 * {@link printable} for a finding or a failure, which is one line: a line
 * break or a tab in it (a JSON parser quotes the text it stopped at) becomes a
 * space, so data cannot start a line of its own.
 */
export function printableLine(value: unknown): string {
  return printable(String(value).replace(/[\t\r\n]+/g, ' '))
}

/** {@link printable} for text of several lines (JSON, a CSV export): tabs and line breaks stay, a lone carriage return does not. */
export function printableText(value: string): string {
  return value.replace(CONTROL, (c, at: number) => (c === '\n' || c === '\t' || (c === '\r' && value[at + 1] === '\n') ? c : '�'))
}
