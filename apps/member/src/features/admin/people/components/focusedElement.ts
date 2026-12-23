/** The element that has focus, unless that is only `<body>`: the opener a dialog returns focus to. */
export function focusedElement(): HTMLElement | null {
  const active = document.activeElement;
  return active instanceof HTMLElement && active !== document.body ? active : null;
}
