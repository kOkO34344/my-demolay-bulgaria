/**
 * Mock stand-in for the app setting `europe_coordinator_email` (M2g.6). In the database a system
 * administrator sets the address; the demo backend answers with a fictional `example.org` address
 * so the contact button can be seen. Tests and e2e specs override it through session storage
 * (cleared between tests): an empty string means "not set".
 */

export const MOCK_EUROPE_COORDINATOR_KEY = 'mdb.mock.europeCoordinatorEmail';

/** Fictional demo address (RFC 2606 domain); never a real person's. */
export const MOCK_EUROPE_COORDINATOR_EMAIL = 'europe.coordinator@example.org';

/** The setting as the mock reads it: `null` when it is empty. */
export function mockEuropeCoordinatorEmail(): string | null {
  let value: string | null;
  try {
    value = window.sessionStorage.getItem(MOCK_EUROPE_COORDINATOR_KEY);
  } catch {
    value = null;
  }
  const email = (value ?? MOCK_EUROPE_COORDINATOR_EMAIL).trim();
  return email === '' ? null : email;
}

/** Sets (or, with `''`, empties) the mock setting for this tab. */
export function setMockEuropeCoordinatorEmail(email: string): void {
  window.sessionStorage.setItem(MOCK_EUROPE_COORDINATOR_KEY, email);
}
