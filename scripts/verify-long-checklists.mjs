import { isMain } from "./screenshots/cli.mjs";
import assert from "node:assert/strict";
import { mkdir, writeFile } from "node:fs/promises";
import { fileURLToPath, URL } from "node:url";
import process from "node:process";
import { captureSuite } from "./screenshots/harness.mjs";
import { fixtureData } from "./screenshots/fixtures.mjs";
import { notesFixture } from "./screenshots/notes-fixtures.mjs";

const root = fileURLToPath(new URL("../", import.meta.url));
const prefix = process.argv[2];
if (isMain(import.meta.url))
  assert(/^v71-[a-z0-9-]+$/.test(prefix), "Supply a fresh V7.1 evidence prefix");
if (isMain(import.meta.url))
  await mkdir(new URL("../progress/v2/M12/", import.meta.url), { recursive: true });
export const cases = ["editor-head", "editor-tail", "sticky-tail"].map((mode) => ({
  name: `long-${mode}`,
  suite: "notes",
  entry: mode.startsWith("sticky") ? "sticky.html" : "index.html",
  surface: mode.startsWith("sticky") ? "sticky" : "tray",
  label: mode.startsWith("sticky") ? "sticky-fixture" : "main",
  font: mode.startsWith("sticky") ? ".sticky-heading" : ".note-editor-title",
  caret: "hide",
  figmaNode: mode.startsWith("sticky") ? "14:531" : "19:182",
  viewport: {
    width: mode.startsWith("sticky") ? 280 : 460,
    height: mode.startsWith("sticky") ? 400 : 680,
  },
  fixture(theme) {
    const data = fixtureData(mode.startsWith("sticky") ? "sticky" : "tray-downloads");
    data.settings.theme = theme;
    data.settings.lastTab = "notes";
    const note = notesFixture()[0];
    note.scope = null;
    note.editToken = "fixture-opened";
    note.value.items = Array.from({ length: 10000 }, (_, index) => ({
      id: `item-${index}`,
      text: index === 9999 ? "مهمة أخيرة ✨ " + "متابعة ".repeat(12) : `Task ${index + 1}`,
      checked: index % 2 === 0,
      future: index,
    }));
    data.notes = [note];
    const responses = {
      get_notes_state: { cards: [note], scope: null, readOnly: false },
      get_note_editor: { note, reminders: [], attachments: [], revisions: [] },
    };
    if (mode.startsWith("sticky"))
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
      if (mode.startsWith("editor"))
        await page.getByRole("button", { name: "Launch checklist", exact: true }).click();
      await page
        .locator(mode.startsWith("sticky") ? ".sticky-surface" : ".note-editor")
        .getByLabel("Note title", { exact: true })
        .waitFor();
      const list = page.getByRole("list", { name: "Checklist, 10000 items", exact: true }).last();
      await list.waitFor();
      assert(
        (await list.locator("[data-checklist-row]").count()) < 40,
        "Mounted row count must stay bounded",
      );
      if (mode.endsWith("tail")) {
        await list.focus();
        await page.keyboard.press("End");
        const last = page.getByLabel("Checklist item 10000", { exact: true });
        await last.waitFor();
        assert(await last.evaluate((element) => element === globalThis.document.activeElement));
        // ResizeObserver must remeasure wrapping in the actual WebView browser.
        await page.waitForTimeout(150);
        if (mode.startsWith("sticky"))
          assert(await last.evaluate((element) => element.getBoundingClientRect().height > 36));
        else {
          await last.fill("آخر تعديل ✨");
          await page.keyboard.press("Tab");
          assert(
            await page
              .getByRole("button", { name: "Remove item 10000", exact: true })
              .evaluate((element) => element === globalThis.document.activeElement),
          );
          await page.keyboard.press("Tab");
          assert(
            await page
              .getByRole("button", { name: "List item", exact: true })
              .evaluate((element) => element === globalThis.document.activeElement),
          );
          await list.focus();
          await page.keyboard.press("Home");
          assert(
            await page
              .getByLabel("Checklist item 1", { exact: true })
              .evaluate((element) => element === globalThis.document.activeElement),
          );
          await list.focus();
          await page.keyboard.press("End");
          assert.equal(
            await page.getByLabel("Checklist item 10000", { exact: true }).inputValue(),
            "آخر تعديل ✨",
          );
        }
      }
      const geometry = await list.evaluate((element) => {
        const rows = [...element.querySelectorAll("[data-checklist-row]")];
        const r = element.getBoundingClientRect();
        return {
          mountedRows: rows.length,
          total: element.getAttribute("aria-label"),
          scrollTop: element.scrollTop,
          height: r.height,
          scrollWidth: element.scrollWidth,
          clientWidth: element.clientWidth,
          positions: rows.map((row) => Number(row.getAttribute("aria-posinset"))),
        };
      });
      assert(
        geometry.mountedRows < 40 && geometry.scrollWidth <= geometry.clientWidth + 1,
        JSON.stringify(geometry),
      );
      await page.evaluate(() => globalThis.document.activeElement?.blur());
      return {
        ...geometry,
        fullListItems: 10000,
        nativeInputUsed: false,
        scope:
          "Production React with owned preview and mocked IPC only; no native lifecycle or performance claim.",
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
if (isMain(import.meta.url)) {
  const report = await captureSuite(
    root,
    {
      milestone: "M12",
      prefix,
      suite: "all",
      repeatCheck: true,
      deterministicCompositor: true,
    },
    cases,
  );
  assert.equal(report.captures.length, 12);
  assert(report.captures.every((capture) => capture.bytes <= 300000));
  globalThis.console.log(
    `Verified 12 exact repeat long-checklist views, bounded rows, keyboard traversal, retained edits and sticky wrapping.`,
  );
}
