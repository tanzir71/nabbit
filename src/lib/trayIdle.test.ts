import { afterEach, describe, expect, it } from "vitest";
import { canDiscardTray } from "./trayIdle";

afterEach(() => {
  document.body.innerHTML = "";
});
describe("tray hidden expiry safety", () => {
  it("discards an empty tray and permits disposable search filters", () => {
    document.body.innerHTML =
      '<input aria-label="Search downloads" value="query"><input type="search" value="query"><textarea></textarea>';
    expect(canDiscardTray(document)).toBe(true);
  });
  it.each([
    "<dialog open><textarea>unsaved note</textarea></dialog>",
    '<section role="dialog">bookmark import preview</section>',
    '<section aria-busy="true">saving</section>',
    '<input type="url" value="https://example.test/video">',
    '<input type="password" value="fixture only">',
    "<textarea>capture draft</textarea>",
    '<select><option value="custom">Custom review</option></select>',
    '<div contenteditable="true">unfinished text</div>',
  ])("retains work without serializing it: %s", (html) => {
    document.body.innerHTML = html;
    expect(canDiscardTray(document)).toBe(false);
  });
  it("retains a changed checkbox and permits its original state", () => {
    document.body.innerHTML = '<input type="checkbox">';
    const field = document.querySelector("input")!;
    field.checked = true;
    expect(canDiscardTray(document)).toBe(false);
    field.checked = false;
    expect(canDiscardTray(document)).toBe(true);
  });
});
