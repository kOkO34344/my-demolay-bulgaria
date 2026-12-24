/** The `aria-describedby` of a control rendered in `Field`. */
export function describedBy(id: string, hint: boolean, error: string | null | undefined) {
  const ids = [hint ? `${id}-hint` : null, error ? `${id}-error` : null].filter(Boolean);
  return ids.length > 0 ? ids.join(' ') : undefined;
}

export const SELECT_CLASS =
  'h-11 w-full rounded-md border border-input bg-card px-3 text-base focus-ring aria-invalid:border-destructive';
