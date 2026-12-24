/** Storage object names and download names, checked before the service key touches anything. */

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const AVATAR_FILE =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}\.(jpg|jpeg|png|webp)$/i;

/** True for `<uid>/avatar/<uuid>.<jpg|jpeg|png|webp>` and nothing else. */
export function isOwnAvatarPath(uid: string, path: string): boolean {
  if (!UUID.test(uid)) return false;
  const prefix = `${uid}/avatar/`;
  return path.startsWith(prefix) && AVATAR_FILE.test(path.slice(prefix.length));
}

const PHOTO_FILE = AVATAR_FILE;

/** True for `events/<event uuid>/<uuid>.<ext>` (the event-images bucket) and nothing else. */
export function isEventImagePath(path: string): boolean {
  const [root, event, file, ...rest] = path.split('/');
  return (
    root === 'events' && rest.length === 0 && UUID.test(event ?? '') && PHOTO_FILE.test(file ?? '')
  );
}

/** True for `<post uuid>/<uuid>.<ext>` (the post-photos bucket) and nothing else. */
export function isPostPhotoPath(path: string): boolean {
  const [post, file, ...rest] = path.split('/');
  return rest.length === 0 && UUID.test(post ?? '') && PHOTO_FILE.test(file ?? '');
}

const MAX_NAME = 120;

/**
 * A name that is safe as the download name of a file: no directory, no control or invisible
 * direction characters, nothing that has a meaning in a URL or a header. Letters of any alphabet
 * stay.
 */
export function safeFileName(name: string): string {
  const base = name.split(/[/\\]/).at(-1) ?? '';
  const cleaned = base
    .normalize('NFC')
    .replace(/[\p{Cc}\p{Cf}\p{Zl}\p{Zp}"<>:|?*#%&;=]/gu, '')
    .replace(/\s{2,}/g, ' ')
    .replace(/^[\s.]+|[\s.]+$/g, '');
  if (cleaned === '') return 'file';
  const characters = Array.from(cleaned);
  if (characters.length <= MAX_NAME) return cleaned;
  const extension = /\.[a-z0-9]{1,8}$/i.exec(cleaned)?.[0] ?? '';
  return characters.slice(0, MAX_NAME - extension.length).join('') + extension;
}
