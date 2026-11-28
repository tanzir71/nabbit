import { isMain } from "./screenshots/cli.mjs";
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
if (isMain(import.meta.url))
  assert(/^v71-[a-z0-9-]+$/.test(prefix), "Supply a fresh evidence prefix");
if (isMain(import.meta.url))
  await mkdir(new URL("../progress/v2/M12/", import.meta.url), { recursive: true });
export const cases = ["notes", "links", "import-running", "import-cancelled"].map((mode) => ({
  name: `large-${mode}`,
  suite: "notes",
  entry: "index.html",
  surface: "tray",
  label: "main",
  caret: "hide",
  font: mode.startsWith("import")
    ? ".bookmark-import h2"
    : mode === "links"
      ? ".link-title > span"
      : ".n-note-title",
  figmaNode: mode.startsWith("import") ? "45:362" : mode === "links" ? "45:452" : "13:242",
  viewport: { width: 460, height: 680 },
  fixture() {
    const data = fixtureData("tray-downloads");
    data.settings.lastTab = "notes";
    const base = notesFixture()[0];
    data.notes = mode.startsWith("import")
      ? []
      : Array.from({ length: 10001 }, (_, index) => ({
          ...base,
          editToken: `fixture-${index}`,
          scope: null,
          value: {
            ...base.value,
            id: `imported-${index}`,
            title: `Imported ${index}`,
            kind: "bookmark",
            url: `https://example.invalid/${index}`,
            priority: "later",
            pinned: false,
            ref: "",
            color: "default",
            labels: [],
            items: [],
          },
        }));
    return {
      data,
      holdBookmarkCommit: mode.startsWith("import"),
      responses: {
        bookmarks_discover: {
          sessionId: "fixture-session",
          readFiles: ["fixture/Bookmarks"],
          sources: [
            {
              id: "fixture-source",
              name: "Owned Chrome fixture",
              browser: "Chrome",
              files: ["fixture/Bookmarks"],
              links: 10001,
              folders: 2,
              skipped: 0,
              error: null,
            },
          ],
        },
        bookmarks_preview: {
          planId: "fixture-plan",
          eligible: 10001,
          duplicates: 0,
          skipped: 0,
          total: 10001,
          files: ["fixture/Bookmarks"],
          scope: null,
        },
        bookmarks_history: [],
        bookmarks_release: null,
        bookmarks_cancel: true,
        bookmarks_commit: {
          id: "fixture-plan",
          imported: 0,
          duplicates: 0,
          skipped: 0,
          firstCardId: null,
          undoAvailable: false,
          cancelled: true,
        },
      },
    };
  },
  async ready(page) {
    try {
      await page
        .getByRole("navigation", { name: "Navigation" })
        .getByRole("button", { name: "Notes", exact: true })
        .waitFor();
      const assertions = {};
      if (mode.startsWith("import")) {
        await page.getByLabel("Notes view and labels", { exact: true }).click();
        await page.getByRole("button", { name: "Import bookmarks", exact: true }).click();
        const dialog = page.getByRole("dialog", { name: "Import bookmarks", exact: true });
        const commit = dialog.getByRole("button", { name: "Import 10,001 links", exact: true });
        await commit.waitFor();
        await page.waitForFunction(
          () =>
            !globalThis.document.querySelector(".bookmark-import footer .n-button:last-child")
              ?.disabled,
        );
        await commit.click();
        await page.evaluate(() =>
          globalThis.__NABBIT_CAPTURE__.emit("notes:import-progress", {
            id: "fixture-plan",
            done: 100,
            total: 10001,
            state: "running",
          }),
        );
        const cancel = dialog.getByRole("button", { name: "Cancel import", exact: true });
        await cancel.waitFor();
        assert(await cancel.isEnabled());
        assert(
          await dialog
            .getByRole("button", { name: "Close bookmark import", exact: true })
            .isDisabled(),
        );
        if (mode === "import-cancelled") {
          await cancel.click();
          await dialog.getByText("Cancelling import…", { exact: true }).waitFor();
          assert(await cancel.isDisabled());
          assert.equal(
            await page.evaluate(() => globalThis.__NABBIT_CAPTURE__.settleBookmarkCommit()),
            1,
          );
          await dialog
            .getByText("Import cancelled. No notes were changed.", { exact: true })
            .waitFor();
          await commit.waitFor();
        }
        const calls = await page.evaluate(() => globalThis.__NABBIT_CAPTURE__.snapshot().calls);
        assert.equal(calls.filter((call) => call.command === "bookmarks_commit").length, 1);
        assert.equal(
          calls.filter((call) => call.command === "bookmarks_cancel").length,
          mode === "import-cancelled" ? 1 : 0,
        );
        assert(
          !calls.some((call) =>
            ["create_note_card", "update_note_card", "save_note_editor"].includes(call.command),
          ),
        );
        Object.assign(assertions, {
          progressTotal: 10001,
          pendingIpc: mode === "import-running",
          cancellationUi: mode === "import-cancelled",
          scope:
            "Owned preview with deliberately held mocked IPC; Rust transactional cancellation is tested separately.",
        });
      } else {
        await page.getByRole("button", { name: "Imported 0", exact: true }).waitFor();
        if (mode === "links")
          await page
            .locator(".notes-filters > button")
            .filter({ hasText: /^Links/ })
            .click();
        const row = mode === "links" ? ".link-row" : ".notes-card-wrap";
        await page.waitForFunction(
          (selector) => globalThis.document.querySelectorAll(selector).length === 200,
          row,
        );
        assert.equal(await page.locator(row).count(), 200);
        await page
          .getByRole("button", {
            name: mode === "links" ? "Show more links" : "Show more notes",
            exact: true,
          })
          .click();
        assert.equal(await page.locator(row).count(), 400);
        if (mode === "notes")
          await page.getByRole("button", { name: "Search notes", exact: true }).click();
        await page
          .getByRole(mode === "notes" ? "searchbox" : "textbox", {
            name: mode === "notes" ? "Search notes" : "Search links",
            exact: true,
          })
          .fill("Imported 10000");
        assert.equal(await page.locator(row).count(), 1);
        Object.assign(assertions, {
          collectionSize: 10001,
          initialRows: 200,
          expandedRows: 400,
          searchedRows: 1,
          lastRecordReachable: true,
        });
      }
      await page.addScriptTag({ content: axe });
      const accessibility = await page.evaluate(() =>
        globalThis.axe.run(globalThis.document, { resultTypes: ["violations", "incomplete"] }),
      );
      assert.equal(
        accessibility.violations.length,
        0,
        JSON.stringify(
          accessibility.violations.map((result) => ({ id: result.id, impact: result.impact })),
        ),
      );
      await page.evaluate(() => globalThis.document.activeElement?.blur());
      return { ...assertions, accessibility, noExternalProfilesOrNativeInput: true };
    } catch (error) {
      const context = await page.evaluate(() => ({
        theme: globalThis.document.documentElement.dataset.theme,
        scale: globalThis.devicePixelRatio,
      }));
      const bytes = await page.screenshot({ scale: "device" });
      assert(bytes.length <= 300000);
      await writeFile(
        new URL(
          `../progress/v2/M12/${prefix}-${mode}-${context.theme}@${context.scale}x-failed.png`,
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
    { milestone: "M12", prefix, suite: "all", repeatCheck: true, deterministicCompositor: true },
    cases,
  );
  assert.equal(report.captures.length, 16);
  assert(report.captures.every((capture) => capture.bytes <= 300000));
  globalThis.console.log(
    "Verified 16 exact-repeat large-import views, default axe scans, bounded collection rendering, global search and cancellation UI.",
  );
}
