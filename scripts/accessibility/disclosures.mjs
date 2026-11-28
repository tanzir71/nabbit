import assert from "node:assert/strict";
import { cases as editorCases } from "../verify-note-editor-screenshots.mjs";
import { cases as tackCases } from "../verify-tack-screenshots.mjs";
import { cases as linkCases } from "../verify-links-screenshots.mjs";
import { fixtureData } from "../screenshots/fixtures.mjs";
import { contextFixture } from "../screenshots/context-fixtures.mjs";
import { filesFixture } from "../screenshots/files-fixtures.mjs";
import { powerFixture } from "../screenshots/power-fixtures.mjs";
import { activate, reach, type } from "./keyboard.mjs";

const base = editorCases.find((value) => value.name === "notes-editor");
const island = {
  entry: "island.html",
  surface: "island",
  label: "island",
  viewport: { width: 720, height: 520 },
};
const detail = (name, prepare) => ({
  ...base,
  name: `detail-${name}`,
  group: "disclosures",
  prepare,
});
export const disclosureScenarios = [
  {
    ...linkCases.find((value) => value.name === "links-selected"),
    name: "detail-link-bulk-label",
    group: "disclosures",
    async prepare(page) {
      await activate(page, page.getByRole("checkbox", { name: /Select Atoll/ }), "Space");
      await activate(page, page.getByRole("checkbox", { name: /Select Fraunces/ }), "Space");
      await activate(page, page.getByRole("button", { name: "Label", exact: true }));
      await type(
        page,
        page.getByRole("textbox", { name: "Labels for selected links", exact: true }),
        "design, review",
      );
    },
  },
  ...["view-menu", "card-menu", "search", "dirty-close", "add-label"].map((mode) =>
    detail(`notes-${mode}`, async (page) => {
      if (mode === "view-menu")
        await activate(page, page.getByLabel("Notes view and labels", { exact: true }));
      else if (mode === "card-menu")
        await activate(page, page.getByLabel("Actions for Launch checklist", { exact: true }));
      else if (mode === "search") {
        await activate(page, page.getByRole("button", { name: "Search notes", exact: true }));
        await type(
          page,
          page.getByRole("searchbox", { name: "Search notes", exact: true }),
          "Launch",
        );
      } else {
        await activate(page, page.getByRole("button", { name: "Launch checklist", exact: true }));
        const dialog = page.getByRole("dialog", { name: "Note editor", exact: true });
        await dialog.waitFor();
        if (mode === "dirty-close") {
          await type(
            page,
            dialog.getByRole("textbox", { name: "Note title", exact: true }),
            "Launch checklist updated",
          );
          await activate(page, page.getByRole("button", { name: "Close editor", exact: true }));
          await page
            .getByRole("alert")
            .filter({ hasText: "Save your changes before closing?" })
            .waitFor();
        } else {
          await activate(page, dialog.getByRole("button", { name: "Add", exact: true }));
          await type(
            page,
            dialog.getByRole("textbox", { name: "Add label", exact: true }),
            "review",
          );
        }
      }
    }),
  ),
  ...["archive", "trash"].map((mode) => ({
    ...detail(`notes-${mode}`, async (page) => {
      await activate(page, page.getByLabel("Notes view and labels", { exact: true }));
      await activate(
        page,
        page.getByRole("button", { name: mode === "archive" ? "Archive" : "Trash", exact: true }),
      );
      await page.getByRole("button", { name: "Launch checklist", exact: true }).waitFor();
    }),
    fixture(...args) {
      const fixture = base.fixture(...args);
      const note = fixture.data.notes[0];
      if (mode === "archive") note.value.archived = true;
      else note.value.trashedAt = "2026-11-26T08:30:00Z";
      return fixture;
    },
  })),
  {
    ...detail("clipboard-actions", async (page) => {
      await page.getByRole("textbox", { name: "Search clipboard", exact: true }).waitFor();
      await reach(page, page.locator(".tray-clipboard-copy").first());
      await activate(page, page.locator(".tray-clipboard-actions summary").first());
    }),
    fixture: () => contextFixture("blocked"),
  },
  {
    ...detail("move-folder-path", async (page) => {
      await activate(
        page,
        page
          .getByRole("navigation", { name: "Island modules" })
          .getByRole("button", { name: "Files", exact: true }),
      );
      await activate(page, page.getByRole("button", { name: /Select hero-mock/ }));
      await activate(page, page.getByRole("button", { name: "Move to…", exact: true }));
      await activate(page, page.getByText("Enter a folder path", { exact: true }));
      await type(
        page,
        page.getByRole("textbox", { name: "Destination folder", exact: true }),
        "D:\\Owned fixtures\\Destination",
      );
    }),
    ...island,
    fixture: () => filesFixture("move-to"),
  },
  ...["running", "completed", "paused", "cancelled"].map((mode) => ({
    ...detail(`download-menu-${mode}`, async (page) => {
      const row = page.getByRole("article", {
        name: `Creative Commons sample, ${mode}`,
        exact: true,
      });
      await reach(page, row);
      await page.keyboard.press("Shift+F10");
      await page
        .getByRole("menu", { name: "Actions for Creative Commons sample", exact: true })
        .waitFor();
    }),
    ...island,
    fixture() {
      const fixture = powerFixture("idle");
      fixture.responses.get_island_surface.state = "expanded";
      fixture.data.jobs = [
        { ...fixture.data.jobs[0], status: mode, outputPath: "C:\\Fixture\\sample.mp4" },
      ];
      return fixture;
    },
    async afterCapture(page) {
      await page.keyboard.press("Escape");
      await page.getByRole("menu").waitFor({ state: "detached" });
      assert(
        await page
          .getByRole("article", { name: `Creative Commons sample, ${mode}`, exact: true })
          .evaluate((el) => el === globalThis.document.activeElement),
      );
      assert.equal(
        await page.locator(".island-host").getAttribute("data-island-state"),
        "expanded",
      );
      return { escapeClosedMenu: true, focusReturnedToQueueRow: true, islandStayedOpen: true };
    },
  })),
  ...["browse", "search", "pin-editor", "history"].map((mode) => ({
    ...detail(`tray-files-${mode}`, async (page) => {
      await page.getByRole("region", { name: "Files, Shelf and Pins", exact: true }).waitFor();
      if (mode === "search") {
        await activate(page, page.getByRole("button", { name: "Search files", exact: true }));
        await type(
          page,
          page.getByRole("searchbox", { name: "Search Shelf and Pins", exact: true }),
          "invoice",
        );
      } else if (mode === "pin-editor") {
        await activate(page, page.getByRole("button", { name: "Add pin…", exact: true }));
        await page.getByRole("form", { name: "Add pin", exact: true }).waitFor();
      } else if (mode === "history")
        await activate(page, page.getByText("File history · 1", { exact: true }));
    }),
    fixture() {
      const fixture = filesFixture("files-top");
      fixture.data.settings.lastTab = "files";
      if (mode === "history")
        fixture.responses.files_history = [
          {
            id: "owned-history",
            destination: { path: "D:\\Owned fixtures\\Invoices" },
            status: "done",
            error: null,
            entries: [
              {
                source: { path: "C:\\Fixture\\one.png" },
                output: "D:\\Owned fixtures\\Invoices\\one.png",
                fingerprint: {},
                verb: "copy",
                undone: false,
              },
            ],
          },
        ];
      return fixture;
    },
  })),
  {
    ...detail("settings-load-error", async (page) => {
      await page
        .getByRole("alert")
        .filter({ hasText: "Owned settings store unavailable" })
        .waitFor();
      await page.getByRole("button", { name: "Try again", exact: true }).waitFor();
    }),
    entry: "settings.html",
    surface: "settings",
    label: "settings",
    viewport: { width: 980, height: 720 },
    fixture: () => ({
      data: fixtureData("settings"),
      failures: { get_settings: "Owned settings store unavailable" },
    }),
  },
  {
    ...detail("sticky-unbound", async (page) => {
      await page.getByText("No note selected", { exact: true }).waitFor();
    }),
    entry: "sticky.html",
    surface: "sticky",
    label: "sticky-fixture",
    viewport: { width: 280, height: 300 },
    fixture: () => ({ data: fixtureData("sticky"), responses: { sticky_snapshot: null } }),
  },
  ...["hover", "drop"].map((mode) => ({
    ...detail(`unsupported-${mode}`, async (page) => {
      await page.waitForFunction(
        () => !globalThis.document.querySelector(".island-morph").dataset.bootstrapping,
      );
      // Arrival is a synthetic external native event, not a mouse operation.
      // The controls and dismissal are then exercised only through key input.
      await page.evaluate(() =>
        globalThis.__NABBIT_CAPTURE__.emit("nabbit://native-drop", {
          kind: "enter",
          payload: { files: [], text: null },
          x: 0,
          y: 0,
          shift: false,
          ctrl: false,
        }),
      );
      await page.locator('[data-island-state="drop"]').waitFor();
      if (mode === "drop") {
        await page.evaluate(() =>
          globalThis.__NABBIT_CAPTURE__.emit("nabbit://native-drop", {
            kind: "drop",
            payload: { files: [], text: null },
            x: 0,
            y: 0,
            shift: false,
            ctrl: false,
          }),
        );
        await page.getByRole("button", { name: "Dismiss", exact: true }).waitFor();
      }
      await page.getByRole("alert").filter({ hasText: "Can't use this here" }).waitFor();
    }),
    ...island,
    fixture: () => powerFixture("idle"),
    async afterCapture(page) {
      await page.keyboard.press("Escape");
      await page.locator('[data-island-state="idle"]').waitFor();
      const calls = await page.evaluate(() => globalThis.__NABBIT_CAPTURE__.snapshot().calls);
      assert(
        !calls.some(({ command }) =>
          /^(start_download|files_execute|island_stage_drop|tool_start|tool_submit)$/.test(command),
        ),
      );
      return { escapeRestoredIdle: true, noDropOrJobStarted: true };
    },
  })),
  {
    ...tackCases.find((value) => value.name === "tack-recovery"),
    name: "detail-recovery-confirmed",
    group: "disclosures",
    async prepare(page) {
      await activate(page, page.getByRole("button", { name: "Connect Tack", exact: true }));
      await type(page, page.getByLabel("Password", { exact: true }), "sample-demo-42");
      await activate(page, page.getByRole("button", { name: "Sign in", exact: true }));
      await page.getByRole("heading", { name: "Save your recovery code" }).waitFor();
      await activate(page, page.getByRole("checkbox"), "Space");
      assert(
        await page.getByRole("button", { name: "I saved it — continue", exact: true }).isEnabled(),
      );
    },
  },
];
