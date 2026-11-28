/** Fail closed: keep editors, imports, reviews and unfinished form input alive.
 * This runs once in response to Rust's hidden-window deadline, never on a poll.
 * No form values (including passwords) are serialized or stored.
 */
export function canDiscardTray(document: Document): boolean {
  if (document.querySelector('dialog[open], [role="dialog"], [aria-busy="true"]')) return false;
  for (const field of document.querySelectorAll("input, textarea, select, [contenteditable]")) {
    if (field instanceof HTMLInputElement) {
      if (
        field.type === "search" ||
        /^search\b/i.test(field.getAttribute("aria-label") ?? "") ||
        ["button", "submit", "reset", "hidden"].includes(field.type)
      )
        continue;
      if (field.type === "checkbox" || field.type === "radio") {
        if (field.checked !== field.defaultChecked) return false;
      } else if (field.value) return false;
    } else if (field instanceof HTMLTextAreaElement || field instanceof HTMLSelectElement) {
      if (field.value) return false;
    } else if (field.textContent?.trim()) return false;
  }
  return true;
}
