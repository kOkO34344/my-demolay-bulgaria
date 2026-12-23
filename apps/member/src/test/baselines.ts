/**
 * Schema version of the mock store at the start of M2d (verified by M2d.0: 9, after M2c.0's bump
 * from 7). M2d.0 bumped SCHEMA_VERSION by two (9 to 11) for the registry store and the seed
 * changes of M2d.2 to M2d.8. The cross-screen test asserts SCHEMA_VERSION >= BASELINE_SCHEMA_VERSION + 2,
 * so no item can lower it; M2e then takes it to 13 and sets its own baseline to 11.
 */
export const BASELINE_SCHEMA_VERSION = 9;
