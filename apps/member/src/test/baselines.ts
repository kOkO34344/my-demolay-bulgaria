/**
 * Schema version of the mock store at the start of M2i (verified by M2i.0: 11, after M2d.0's bump
 * from 9). M2i.0 bumped SCHEMA_VERSION by one (11 to 12) for the events columns, the legal versions
 * and the consent status; items never bump it. The test in data/store/schemaVersion.test.ts asserts
 * SCHEMA_VERSION >= BASELINE_SCHEMA_VERSION + 1, so no item can lower it. The beta chapter
 * questionnaire takes it to 13 (baseline 12); M2f and the role tips then take the next number.
 */
export const BASELINE_SCHEMA_VERSION = 12;
