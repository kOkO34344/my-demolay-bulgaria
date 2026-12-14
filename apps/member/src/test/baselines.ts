/**
 * Schema version of the mock store at the end of M2b. M2c.0 bumped SCHEMA_VERSION by two (7 to 9)
 * for the seed changes of the administration console. The M2c.8 cross-screen test asserts
 * SCHEMA_VERSION >= BASELINE_SCHEMA_VERSION + 2, so no item can lower it.
 */
export const BASELINE_SCHEMA_VERSION = 7;
