/** Puts the cursor in the form field with this id (the one that is wrong); select = mark its text. */
export function focusField(id: string, select = false) {
  requestAnimationFrame(() => {
    const el = document.getElementById(id) as HTMLInputElement | null;
    el?.focus();
    if (select) el?.select();
  });
}
