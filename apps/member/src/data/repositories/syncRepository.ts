import type {
  CreateImportInput,
  DemoSample,
  ID,
  IntegrationStatus,
  RegistryRowInput,
  ResolveSyncExceptionInput,
  SyncException,
  SyncExceptionQuery,
  SyncJob,
  SyncJobDetail,
  SyncResult,
  ValidateImportResult,
} from '@/domain';

/**
 * Registry import: the DI export (a CSV file) is checked in the browser, sent in batches, turned
 * into a plan by the server, reviewed and applied. Every read needs `integration.read`, every
 * write `integration.manage`; applying an import and the "map a position" resolution also need
 * `system.manage`. Names in brackets are the database RPCs.
 */
export interface SyncRepository {
  /** [registry_status] */
  getStatus(): Promise<IntegrationStatus>;

  /** [list_registry_imports] newest first, at most 100 */
  listJobs(): Promise<SyncJob[]>;

  /** [get_registry_import] job, the result (applied or failed only) and its exceptions */
  getJob(jobId: ID): Promise<SyncJobDetail>;

  /**
   * [registry_import_create] returns the import id.
   * @throws ConflictError('admin.errors.importRunning') while another import is open
   */
  createImport(input: CreateImportInput): Promise<ID>;

  /** [registry_import_stage] at most 500 rows per call; returns the number of rows staged. */
  stageRows(importId: ID, rows: RegistryRowInput[]): Promise<number>;

  /** [registry_import_validate] allowed in `staging` and `validated`; builds the plan. */
  validateImport(importId: ID): Promise<ValidateImportResult>;

  /**
   * [registry_import_apply] needs `system.manage`. Does NOT throw when the apply fails: the job
   * status becomes `failed` and the result carries the error.
   * @throws ConflictError('admin.errors.planStale') when mappings or chapter codes changed
   */
  applyImport(importId: ID, planHash: string): Promise<SyncResult>;

  /** [registry_import_discard] only in `staging` or `validated` */
  discardImport(importId: ID): Promise<void>;

  /** [list_registry_exceptions] newest first, at most 500 */
  listExceptions(query?: SyncExceptionQuery): Promise<SyncException[]>;

  /** [resolve_registry_exception] `map_position` also needs `system.manage` */
  resolveException(id: ID, input: ResolveSyncExceptionInput): Promise<SyncException>;

  /** [ignore_registry_exception] */
  ignoreException(id: ID, note: string): Promise<SyncException>;

  /** Mock only: a fictional sample file built from the current registry (demo mode). */
  demoSample?(): Promise<DemoSample>;
}
