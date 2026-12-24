import type { ChapterSetupRepository } from '@/data/repositories';

/** Mock `ChapterSetupRepository`, registered by M2e.0 with no methods; M2e.5 writes it. */
export function createMockChapterSetupRepository(): ChapterSetupRepository {
  return {};
}
