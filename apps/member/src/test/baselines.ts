/**
 * Schema version of the mock store. M2i.0 took it from 11 to 12; the beta chapter questionnaire
 * took it to 13; the role tips (M2g.10) took it to 14; M2f took it to 15. M2e.0 takes it to 17
 * (baseline 15, plus two: stage 1 changes the store shape with the office terms, stage 2 the seeds
 * again with minutes and gap answers). The test in data/store/schemaVersion.test.ts asserts
 * SCHEMA_VERSION >= BASELINE_SCHEMA_VERSION + 2, so nothing can lower it.
 */
export const BASELINE_SCHEMA_VERSION = 15;
