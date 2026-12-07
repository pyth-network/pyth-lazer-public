// An assistant can repeat the caller's access token in free text. Tokens are
// unbroken runs of 30 or more of these characters. Tool names are shorter.
// The PostHog SDK cuts a long string and adds "..." before this code runs, so
// the run before a final "..." can be the start of a token of any length.
const KEY_LIKE = /[A-Za-z0-9_-]{30,}|[A-Za-z0-9_-]+(?=\.\.\.$)/g;

export function redactKeyLike(value: unknown): unknown {
  if (typeof value === "string") {
    return value.replace(KEY_LIKE, "[redacted]");
  } else if (Array.isArray(value)) {
    return value.map(redactKeyLike);
  } else if (value !== null && typeof value === "object") {
    return Object.fromEntries(
      Object.entries(value).map(([key, item]) => [key, redactKeyLike(item)]),
    );
  } else {
    return value;
  }
}
