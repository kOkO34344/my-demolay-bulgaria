export const SLUGS: string[];
export const LANGS: string[];
export const LEGAL_DIR: string;
export const SOURCE_DIR: string;
export interface LegalProblem {
  file: string;
  rule: string;
}
export interface CheckLegalOptions {
  dir?: string;
  env?: Record<string, string | undefined> | null;
  sourceDir?: string | null;
  allowed?: string[];
}
export function checkLegal(options?: CheckLegalOptions): LegalProblem[];
