const DOT_SEGMENT = /^\.{1,2}$/;

/**
 * Template tag for `/api/...` URLs. Percent-encodes every interpolated value
 * with `encodeURIComponent` so untrusted or route-derived values stay within
 * their path segment or query parameter.
 *
 * Dot segments (`.` and `..`) in the path portion are encoded as `%252E` per
 * dot because `encodeURIComponent` leaves dots unencoded and browsers collapse
 * both raw and single-encoded dot segments (`%2E%2E`) before sending a request.
 * Query values (after `?`) are exempt so literal `.` and `..` remain searchable.
 */
export function apiPath(strings: TemplateStringsArray, ...values: (string | number)[]): string {
  return values.reduce<string>((url, value, i) => {
    const text = String(value);
    const inPath = !url.includes("?");
    const encoded =
      inPath && DOT_SEGMENT.test(text)
        ? text.replaceAll(".", "%252E")
        : encodeURIComponent(text);
    return url + encoded + strings[i + 1];
  }, strings[0]);
}
