/**
 * Schema version of the mock store at the start of M2g (usage, library uploads, parents): 15, after
 * M2f's merge with main. M2g.0 bumps SCHEMA_VERSION once, 15 to 16, for the usage seed, the member
 * submissions and the parents' posts (the spec's 17 assumed M2e had merged first; M2e and M2h set
 * their own value when they merge). Items never bump it. The test in
 * data/store/schemaVersion.test.ts asserts SCHEMA_VERSION >= BASELINE_SCHEMA_VERSION + 1, so nothing
 * can lower it.
 */
export const BASELINE_SCHEMA_VERSION = 15;
