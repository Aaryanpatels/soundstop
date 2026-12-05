// Errors and response helpers shared by every route.
export class HttpError extends Error {
  constructor(status, code, message, details) {
    super(message);
    this.status = status;
    this.code = code;
    this.details = details;
  }
}

export const badRequest   = (msg, details) => new HttpError(400, 'invalid_input', msg, details);
export const unauthorized = (msg = 'Sign in to continue.') => new HttpError(401, 'unauthorized', msg);
export const forbidden    = (msg = 'You do not have permission to do that.') => new HttpError(403, 'forbidden', msg);
export const notFound     = (what = 'Resource') => new HttpError(404, 'not_found', `${what} not found.`);
export const conflict     = (msg, details) => new HttpError(409, 'conflict', msg, details);
/** A business rule (policy) blocked the action. 422 so clients can show the policy text. */
export const policyViolation = (msg, policyKey, details) =>
  new HttpError(422, 'policy_violation', msg, { policy: policyKey, ...details });

/** Explicit status/body reply. Handlers may also just return a plain object (200). */
export const reply = (status, body, headers) => ({ __reply: true, status, body, headers });
export const created = (body) => reply(201, body);
export const noContent = () => reply(204, null);
