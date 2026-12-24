/**
 * Saves a Blob as a file: object URL, hidden link, click, revoke. Page tests mock this module (jsdom has no
 * `URL.createObjectURL`).
 */
export function downloadBlob(blob: Blob, filename: string): void {
  const url = URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.href = url;
  link.download = filename;
  link.hidden = true;
  document.body.append(link);
  link.click();
  link.remove();
  URL.revokeObjectURL(url);
}
