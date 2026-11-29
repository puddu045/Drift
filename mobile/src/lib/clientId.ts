/** A locally-unique id for optimistic sends — only needs to be unique
 * among this device's own in-flight messages long enough to reconcile the
 * optimistic entry against the server's broadcast/response, not globally
 * unique or cryptographically random, so no uuid dependency is needed. */
export function generateClientId(): string {
  return `${Date.now()}-${Math.random().toString(36).slice(2, 10)}`;
}
