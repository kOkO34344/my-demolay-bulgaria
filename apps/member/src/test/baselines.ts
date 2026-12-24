/**
 * Schema version of the mock store at the start of M2f (13, after the beta chapter questionnaire's
 * bump from 12). M2f bumped SCHEMA_VERSION by one (13 to 14) for the dues ledger in the mock store;
 * items never bump it. The test in data/store/schemaVersion.test.ts asserts
 * SCHEMA_VERSION >= BASELINE_SCHEMA_VERSION + 1, so no item can lower it. The role tips and M2e
 * then take the next numbers.
 */
export const BASELINE_SCHEMA_VERSION = 13;
