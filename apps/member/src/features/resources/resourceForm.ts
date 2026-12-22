import {
  FILE_TYPES,
  type FileType,
  type ID,
  type Locale,
  type ResourceCategory,
  type ResourceInput,
  type ResourceLanguage,
  type ResourceTranslation,
  type ResourceView,
  type ResourceVisibility,
} from '@/domain';

/** Select value for "National" (a select cannot hold null). */
export const NATIONAL_CHOICE = 'national';

/**
 * Form values: both languages always present (empty strings while unwritten) and the chapter as a
 * string, so every field is controlled. `toResourceInput` maps them to what the server validates.
 */
export interface ResourceFormValues {
  translations: Record<Locale, ResourceTranslation>;
  category: ResourceCategory;
  language: ResourceLanguage;
  /** '' until a file is picked. */
  fileType: FileType | '';
  fileName: string;
  /** Bytes; 0 until a file is picked. */
  fileSize: number;
  version: string;
  /** A chapter id, or NATIONAL_CHOICE. */
  chapterId: string;
  visibility: ResourceVisibility;
}

const EMPTY_TRANSLATION: ResourceTranslation = { title: '', description: '' };

export function emptyResourceForm(chapterId: ID | null): ResourceFormValues {
  return {
    translations: { en: { ...EMPTY_TRANSLATION }, bg: { ...EMPTY_TRANSLATION } },
    category: 'meetings',
    language: 'both',
    fileType: '',
    fileName: '',
    fileSize: 0,
    version: '1.0',
    chapterId: chapterId ?? NATIONAL_CHOICE,
    visibility: 'all_members',
  };
}

export function resourceToForm(resource: ResourceView): ResourceFormValues {
  return {
    translations: {
      en: { ...EMPTY_TRANSLATION, ...resource.translations.en },
      bg: { ...EMPTY_TRANSLATION, ...resource.translations.bg },
    },
    category: resource.category,
    language: resource.language,
    fileType: resource.fileType,
    fileName: resource.fileName,
    fileSize: resource.fileSize,
    version: resource.version,
    chapterId: resource.chapterId ?? NATIONAL_CHOICE,
    visibility: resource.visibility,
  };
}

/** The input the server validates: trimmed text, an empty language dropped, the chapter as id or null. */
export function toResourceInput(values: ResourceFormValues): ResourceInput {
  const translations: ResourceInput['translations'] = {};
  for (const locale of ['en', 'bg'] as const) {
    const title = values.translations[locale].title.trim();
    const description = values.translations[locale].description.trim();
    if (title || description) translations[locale] = { title, description };
  }
  return {
    translations,
    category: values.category,
    language: values.language,
    // '' fails the schema's enum check with the "select an option" message.
    fileType: values.fileType as FileType,
    fileName: values.fileName.trim(),
    fileSize: values.fileSize,
    version: values.version.trim(),
    chapterId: values.chapterId === NATIONAL_CHOICE ? null : values.chapterId,
    visibility: values.visibility,
  };
}

/** Lower-case extension of a file name, without the dot ('' when there is none). */
function extensionOf(fileName: string): string {
  const dot = fileName.lastIndexOf('.');
  return dot > 0 ? fileName.slice(dot + 1).toLowerCase() : '';
}

/** The file type for an extension (jpeg counts as jpg); null when it is not one we accept. */
export function fileTypeFromName(fileName: string): FileType | null {
  const extension = extensionOf(fileName.trim());
  const normalised = extension === 'jpeg' ? 'jpg' : extension;
  return (FILE_TYPES as readonly string[]).includes(normalised) ? (normalised as FileType) : null;
}

/** The largest file the project's storage takes (the Free plan cap; the server limit is the same). */
export const MAX_UPLOAD_MB = 50;
const MAX_UPLOAD_BYTES = MAX_UPLOAD_MB * 1024 * 1024;

export type PickedFile =
  | { ok: true; fileName: string; fileSize: number; fileType: FileType }
  | { ok: false; error: 'unknownExtension' | 'fileName' | 'tooLarge' };

/**
 * Reads only the name, the size and the extension of a picked file, never its bytes. A name with
 * a path separator (or a control character) is refused, and so is a file over the upload limit.
 */
export function readPickedFile(file: { name: string; size: number }): PickedFile {
  const fileName = file.name.trim();
  // eslint-disable-next-line no-control-regex
  if (fileName === '' || /[\\/\u0000-\u001f]/.test(fileName))
    return { ok: false, error: 'fileName' };
  // Size first: a file that is too large says so whatever its name.
  if (file.size > MAX_UPLOAD_BYTES) return { ok: false, error: 'tooLarge' };
  const fileType = fileTypeFromName(fileName);
  if (!fileType) return { ok: false, error: 'unknownExtension' };
  return { ok: true, fileName, fileSize: file.size, fileType };
}
