/** Checks that a value names an IANA time zone known to the runtime. */
export function isTimeZone(value: unknown): value is string {
  if (typeof value !== 'string' || value.length > 100 ||
      !/^[A-Za-z][A-Za-z_0-9+-]*(?:\/[A-Za-z_0-9+-]+)*$/.test(value)) return false;
  try {
    new Intl.DateTimeFormat('ru', {timeZone: value});
    return true;
  } catch {
    return false;
  }
}
