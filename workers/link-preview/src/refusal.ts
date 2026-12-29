/** Every way the service says no. The codes are its contract; the app reads none of them out loud. */
const STATUS = {
  invalid_url: 400,
  forbidden_origin: 403,
  not_found: 404,
  method_not_allowed: 405,
  not_html: 415,
  blocked_destination: 422,
  rate_limited: 429,
  fetch_failed: 502,
} as const;

export type RefusalCode = keyof typeof STATUS;

export class Refusal extends Error {
  readonly status: number;

  constructor(readonly code: RefusalCode) {
    super(code);
    this.status = STATUS[code];
  }
}
