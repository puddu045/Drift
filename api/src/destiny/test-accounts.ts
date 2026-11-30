/** An empty list disables the temporary admin testing controls. */
export function destinyTestAccounts(): string[] {
  return [...new Set((process.env.DESTINY_TEST_USER_IDS ?? '').toLowerCase()
    .split(',').map(id => id.trim()).filter(id => /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/.test(id)))];
}
