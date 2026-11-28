import assert from "node:assert/strict";
import { cases as longCases } from "../verify-long-checklists.mjs";
import { cases as importCases } from "../verify-large-imports.mjs";
import { activate, inspectFocus, reach } from "./keyboard.mjs";

export const largeScenarios = [
  ...longCases.map((value) => ({
    ...value,
    group: "virtualized-checklists",
    async prepare(page) {
      if (value.name.startsWith("long-editor")) {
        // The card's disclosure offers Edit without traversing its 10,000
        // checkbox controls. Use that ordinary keyboard route to the editor.
        await activate(page, page.getByLabel("Actions for Launch checklist", { exact: true }));
        await activate(page, page.getByRole("button", { name: "Edit", exact: true }));
      }
      const list = page.getByRole("list", { name: "Checklist, 10000 items", exact: true }).last();
      await reach(page, list);
      await page.keyboard.press(value.name.endsWith("head") ? "Home" : "End");
    },
    async keyboardWalk(page) {
      const list = page.getByRole("list", { name: "Checklist, 10000 items", exact: true }).last();
      const visited = [],
        problems = [];
      const sample = async () => {
        const state = await page.evaluate(inspectFocus);
        delete state.expected;
        visited.push(state);
        if (!state.active || state.active.ariaHidden || !state.indicator?.withinViewport)
          problems.push({ kind: "virtualized-checklist-focus", state });
      };
      const editor = value.name.startsWith("long-editor");
      // First-row fields can return to the list landmark by reverse traversal.
      if (value.name.endsWith("head")) {
        await page.waitForFunction(
          () =>
            globalThis.document.activeElement?.getAttribute("aria-label") === "Checklist item 1",
        );
        await sample();
        await page.keyboard.press("Shift+Tab");
        await sample();
        await page.keyboard.press("Shift+Tab");
        assert(await list.evaluate((el) => el === globalThis.document.activeElement));
        await sample();
        await page.keyboard.press("End");
      }
      await page.waitForFunction(
        () =>
          globalThis.document.activeElement?.getAttribute("aria-label") === "Checklist item 10000",
      );
      await sample();
      await page.keyboard.press("Tab");
      const exit = page.getByRole("button", { name: "Remove item 10000", exact: true });
      assert(await exit.evaluate((el) => el === globalThis.document.activeElement));
      await sample();
      if (!editor) {
        await page.keyboard.press("Tab");
        assert(
          await page
            .getByRole("button", { name: "List item", exact: true })
            .evaluate((el) => el === globalThis.document.activeElement),
        );
        await sample();
      }
      // Forward traversal from the tail reaches the other editor controls and
      // wraps to the list landmark without visiting 10,000 rows again.
      await reach(page, list);
      await page.keyboard.press("Home");
      await page.waitForFunction(
        () => globalThis.document.activeElement?.getAttribute("aria-label") === "Checklist item 1",
      );
      await sample();
      await page.keyboard.press("Shift+Tab");
      await sample();
      await page.keyboard.press("Shift+Tab");
      assert(await list.evaluate((el) => el === globalThis.document.activeElement));
      await sample();
      await page.keyboard.press(value.name.endsWith("head") ? "Home" : "End");
      await page.waitForFunction(
        (label) => globalThis.document.activeElement?.getAttribute("aria-label") === label,
        value.name.endsWith("head") ? "Checklist item 1" : "Checklist item 10000",
      );
      const mountedRows = await list.locator("[data-checklist-row]").count();
      assert(mountedRows < 40, "The 10,000-item list must retain a bounded render window");
      await sample();
      return {
        scope:
          "Keyboard-only traversal of the virtualized widget; common editor/sticky controls are covered by the full surface walks",
        logicalItems: 10000,
        mountedRows,
        homeAndEndReached: true,
        tailExitedWithTab: true,
        expected: ["First row", "Last row", "List landmark", "Exit control"],
        visited,
        problems,
      };
    },
  })),
  ...importCases
    .filter((value) => value.name.startsWith("large-import"))
    .map((value) => ({
      ...value,
      group: "bookmark-import-progress",
      async prepare(page) {
        await activate(page, page.getByLabel("Notes view and labels", { exact: true }));
        await activate(page, page.getByRole("button", { name: "Import bookmarks", exact: true }));
        await activate(
          page,
          page.getByRole("button", { name: "Import 10,001 links", exact: true }),
        );
        await page.evaluate(() =>
          globalThis.__NABBIT_CAPTURE__.emit("notes:import-progress", {
            id: "fixture-plan",
            done: 100,
            total: 10001,
            state: "running",
          }),
        );
        const cancel = page.getByRole("button", { name: "Cancel import", exact: true });
        await cancel.waitFor();
        assert(await cancel.isEnabled());
        if (value.name.endsWith("cancelled")) {
          await activate(page, cancel);
          await page.getByText("Cancelling import…", { exact: true }).waitFor();
          assert.equal(
            await page.evaluate(() => globalThis.__NABBIT_CAPTURE__.settleBookmarkCommit()),
            1,
          );
          await page
            .getByText("Import cancelled. No notes were changed.", { exact: true })
            .waitFor();
        }
      },
    })),
];
