/**
 * Schema version of the mock store at the start of M2g.10 (tours): 12, after M2i.0's bump from 11
 * for the events columns, the legal versions and the consent status. M2g.10 took SCHEMA_VERSION to 13
 * for the `toursSeen` collection (the spec's 17 after M2g is superseded, as this lands earlier; M2f
 * also plans 13, so whichever merges second takes 14 and sets its own baseline). Items never bump it
 * beyond their own record shape. The test in data/store/schemaVersion.test.ts asserts
 * SCHEMA_VERSION >= BASELINE_SCHEMA_VERSION + 1, so nothing can lower it.
 */
export const BASELINE_SCHEMA_VERSION = 12;
