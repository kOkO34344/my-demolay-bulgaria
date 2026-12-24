/**
 * Schema version of the mock store. M2i.0 took it from 11 to 12; the beta chapter questionnaire
 * took it to 13; the role tips (M2g.10, the `toursSeen` collection) take it to 14 with baseline 13.
 * M2f, merging later, takes the next number. The test in data/store/schemaVersion.test.ts asserts
 * SCHEMA_VERSION >= BASELINE_SCHEMA_VERSION + 1, so nothing can lower it.
 */
export const BASELINE_SCHEMA_VERSION = 13;
