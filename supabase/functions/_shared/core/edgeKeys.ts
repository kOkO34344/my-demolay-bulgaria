/**
 * Every `edgeErrors.errors.*` key a function may answer with. `edgeKeys.test.ts` keeps this list,
 * the code and the two i18n bundles equal.
 */
export const EDGE_ERROR_NAMES = [
  'invalidRequest',
  'unauthorized',
  'forbidden',
  'rateLimited',
  'deliveryFailed',
  'emailUnavailable',
  'smsUnavailable',
  'smsBudget',
  'notConfigured',
  'serverError',
  'fileMissing',
  'imageTooLarge',
  'imageUnsupported',
  'imageUnreadable',
  'ritualNotPdf',
  'ritualTooLarge',
  'ritualUnreadable',
  'payloadTooLarge',
  'notFound',
  'originNotAllowed',
  'humanCheckFailed',
] as const;

export const EDGE_ERROR_KEYS: readonly string[] = EDGE_ERROR_NAMES.map(
  (name) => `edgeErrors.errors.${name}`,
);
