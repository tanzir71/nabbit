import assert from "node:assert/strict";
import { mkdir, readFile, writeFile } from "node:fs/promises";
import { fileURLToPath, URL } from "node:url";
import process from "node:process";
import { captureSuite } from "./screenshots/harness.mjs";
import { fixtureData } from "./screenshots/fixtures.mjs";
import { notesFixture } from "./screenshots/notes-fixtures.mjs";

const root = fileURLToPath(new URL("../", import.meta.url));
const axe = await readFile(new URL("../node_modules/axe-core/axe.min.js", import.meta.url), "utf8");
const prefix = process.argv[2];
assert(/^v71-[a-z0-9-]+$/.test(prefix), "Supply a fresh evidence prefix");
await mkdir(new URL("../progress/v2/M12/", import.meta.url), { recursive: true });
const cases = ["cards", "editor", "sticky"].map((mode) => ({
  name: `unknown-colour-${mode}`,
  suite: "notes",
  entry: mode === "sticky" ? "sticky.html" : "index.html",
  surface: mode === "sticky" ? "sticky" : "tray",
  label: mode === "sticky" ? "sticky-fixture" : "main",
  font:
    mode === "sticky"
      ? ".sticky-heading"
      : mode === "editor"
        ? ".note-editor-title"
        : ".n-note-title",
  caret: "hide",
  figmaNode: mode === "sticky" ? "14:531" : mode === "editor" ? "19:182" : "13:242",
  viewport: { width: mode === "sticky" ? 280 : 460, height: mode === "sticky" ? 400 : 680 },
  fixture(theme) {
    const data = fixtureData(mode === "sticky" ? "sticky" : "tray-downloads");
    data.settings.theme = theme;
    data.settings.lastTab = "notes";
    const note = notesFixture()[0];
    note.scope = null;
    note.editToken = "future-colour-opened";
    note.value.color = "ultraviolet";
    data.notes = [note];
    const responses = {
      get_notes_state: { cards: [note], scope: null, readOnly: false },
      get_note_editor: { note, reminders: [], attachments: [], revisions: [] },
    };
    if (mode === "sticky")
      Object.assign(responses, {
        sticky_snapshot: {
          binding: { instance: "fixture-window", cardId: note.value.id, scope: null },
          profile: {
            monitor: "fixture-monitor",
            x: 32,
            y: 64,
            width: 280,
            height: 400,
            pinned: true,
            opacity: 100,
          },
          monitors: [
            { id: "fixture-monitor", name: "Fixture display", primary: true, scaleFactor: 1 },
          ],
          content: { status: "ready", note, checkpoint: null, currentScope: null, readOnly: false },
          theme,
          nativeOpacity: false,
        },
        sticky_ready: null,
        sticky_checkpoint: null,
        sticky_clear_checkpoint: null,
        sticky_close: null,
      });
    return { data, responses };
  },
  async ready(page) {
    try {
      if (mode === "editor")
        await page.getByRole("button", { name: "Launch checklist", exact: true }).click();
      const target = page
        .locator(
          mode === "sticky"
            ? ".sticky-surface"
            : mode === "editor"
              ? ".note-editor"
              : ".n-note-card",
        )
        .first();
      await target.waitFor();
      if (mode !== "cards") await target.getByLabel("Note title", { exact: true }).waitFor();
      assert.equal(await target.getAttribute("data-color"), "default");
      if (mode === "editor")
        assert.equal(
          await page
            .getByRole("button", { name: "Default colour", exact: true })
            .getAttribute("aria-pressed"),
          "true",
        );
      const colors = await target.evaluate((element) => ({
        actual: globalThis.getComputedStyle(element).backgroundColor,
        expected: `rgb(${globalThis.getComputedStyle(globalThis.document.documentElement).getPropertyValue("--note-default-rgb").trim().split(/\s+/).join(", ")})`,
      }));
      assert.equal(colors.actual, colors.expected, JSON.stringify(colors));
      await page.addScriptTag({ content: axe });
      const accessibility = await page.evaluate(() =>
        globalThis.axe.run(globalThis.document, { resultTypes: ["violations", "incomplete"] }),
      );
      assert.equal(
        accessibility.violations.length,
        0,
        JSON.stringify(accessibility.violations.map((v) => ({ id: v.id, impact: v.impact }))),
      );
      await page.evaluate(() => globalThis.document.activeElement?.blur());
      return {
        storedKey: "ultraviolet",
        renderedKey: "default",
        colors,
        accessibility,
        scope:
          "Production preview with mocked IPC; actual HTTP/SQLite colour preservation is covered separately by the Rust sync test.",
      };
    } catch (error) {
      const metadata = await page.evaluate(() => ({
        theme: globalThis.document.documentElement.dataset.theme,
        scale: globalThis.devicePixelRatio,
      }));
      const bytes = await page.screenshot({ scale: "device" });
      assert(bytes.length <= 300000);
      await writeFile(
        new URL(
          `../progress/v2/M12/${prefix}-${mode}-${metadata.theme}@${metadata.scale}x-failed.png`,
          import.meta.url,
        ),
        bytes,
        { flag: "wx" },
      );
      throw error;
    }
  },
}));
const report = await captureSuite(
  root,
  { milestone: "M12", prefix, suite: "all", repeatCheck: true, deterministicCompositor: true },
  cases,
);
assert.equal(report.captures.length, 12);
globalThis.console.log(
  "Verified 12 exact-repeat unknown-colour views with default backgrounds, selected default swatch and default axe scans.",
);
