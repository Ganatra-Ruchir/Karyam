/**
 * Copy only the allow-listed own properties of `body`. Used wherever a request body
 * would otherwise be spread into a create/update, so a client cannot set fields
 * (status, ownership, audit metadata) that the endpoint never meant to expose.
 */
export function pickFields(body: unknown, allowed: readonly string[]): Record<string, any> {
  const out: Record<string, any> = {};
  if (!body || typeof body !== 'object') return out;
  for (const key of allowed) {
    if (Object.prototype.hasOwnProperty.call(body, key)) out[key] = (body as Record<string, any>)[key];
  }
  return out;
}
