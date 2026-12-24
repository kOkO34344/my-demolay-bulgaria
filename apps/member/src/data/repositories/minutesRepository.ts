/**
 * Chapter meeting minutes (Протокол) and their attendance list (M2e.3, M2e.4). Registered by
 * M2e.0 with no methods so the registry, the mock and the Supabase adapter agree before stage 2;
 * M2e.3 writes the methods (SQL: `save_minutes`, `submit_minutes`, `return_minutes`,
 * `approve_minutes`, `reopen_minutes`, `get_minutes`, `list_minutes`, `office_absence_flags`).
 */
export type MinutesRepository = Record<never, never>;
