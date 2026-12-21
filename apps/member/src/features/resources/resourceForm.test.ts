import { describe, expect, it } from 'vitest';

import { resourceInputSchema } from '@/domain/schemas';
import type { ResourceView } from '@/domain';

import {
  emptyResourceForm,
  fileTypeFromName,
  NATIONAL_CHOICE,
  readPickedFile,
  resourceToForm,
  toResourceInput,
} from './resourceForm';

describe('resourceForm', () => {
  it('maps extensions to file types, case-insensitively', () => {
    expect(fileTypeFromName('Agenda.PDF')).toBe('pdf');
    expect(fileTypeFromName('photo.jpeg')).toBe('jpg');
    expect(fileTypeFromName('notes.txt')).toBe('txt');
    expect(fileTypeFromName('setup.exe')).toBeNull();
    expect(fileTypeFromName('noextension')).toBeNull();
    expect(fileTypeFromName('.pdf')).toBeNull();
  });

  it('an unknown extension is a validation error, and a known one reads name, size and type', () => {
    expect(readPickedFile({ name: 'virus.exe', size: 10 })).toEqual({
      ok: false,
      error: 'unknownExtension',
    });
    expect(readPickedFile({ name: ' rota.xlsx ', size: 2048 })).toEqual({
      ok: true,
      fileName: 'rota.xlsx',
      fileSize: 2048,
      fileType: 'xlsx',
    });
  });

  it('rejects names with path separators', () => {
    expect(readPickedFile({ name: '../secret.pdf', size: 1 })).toEqual({
      ok: false,
      error: 'fileName',
    });
    expect(readPickedFile({ name: 'a\\b.pdf', size: 1 })).toEqual({ ok: false, error: 'fileName' });
  });

  it('trims, drops an empty language and maps the national choice to null', () => {
    const values = emptyResourceForm(null);
    values.translations.en = { title: '  Rota  ', description: ' ' };
    values.fileName = ' rota.pdf ';
    values.fileType = 'pdf';
    values.fileSize = 5;
    values.version = ' 1.1 ';
    const input = toResourceInput(values);
    expect(input.translations).toEqual({ en: { title: 'Rota', description: '' } });
    expect(input).toMatchObject({ fileName: 'rota.pdf', version: '1.1', chapterId: null });
    expect(resourceInputSchema.safeParse(input).success).toBe(true);
    expect(toResourceInput(emptyResourceForm('ch-1')).chapterId).toBe('ch-1');
  });

  it('round-trips a resource through the form', () => {
    const resource = {
      id: 'res-x',
      translations: { en: { title: 'Rota', description: 'Who opens' } },
      category: 'forms',
      language: 'en',
      fileType: 'pdf',
      fileName: 'rota.pdf',
      fileSize: 1000,
      version: '2.0',
      chapterId: null,
      visibility: 'leadership',
    } as unknown as ResourceView;
    const form = resourceToForm(resource);
    expect(form.chapterId).toBe(NATIONAL_CHOICE);
    expect(form.translations.bg).toEqual({ title: '', description: '' });
    expect(toResourceInput(form)).toEqual({
      translations: { en: { title: 'Rota', description: 'Who opens' } },
      category: 'forms',
      language: 'en',
      fileType: 'pdf',
      fileName: 'rota.pdf',
      fileSize: 1000,
      version: '2.0',
      chapterId: null,
      visibility: 'leadership',
    });
  });

  it('refuses a file over 50 MB and accepts one of exactly 50 MB', () => {
    expect(readPickedFile({ name: 'big.pdf', size: 50 * 1024 * 1024 + 1 })).toEqual({
      ok: false,
      error: 'tooLarge',
    });
    expect(readPickedFile({ name: 'ok.pdf', size: 50 * 1024 * 1024 })).toMatchObject({ ok: true });
  });
});
