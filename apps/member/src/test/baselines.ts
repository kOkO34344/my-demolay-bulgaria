/**
 * Schema version of the mock store at the start of M2f (verified by M2f.0: 12, after M2i.0's bump
 * from 11). M2f.0 bumped SCHEMA_VERSION by one (12 to 13) for the dues ledger in the mock store;
 * items never bump it. The test in data/store/schemaVersion.test.ts asserts
 * SCHEMA_VERSION >= BASELINE_SCHEMA_VERSION + 1, so no item can lower it. M2e then takes it to 15
 * and sets its own baseline to 13.
 */
export const BASELINE_SCHEMA_VERSION = 12;
