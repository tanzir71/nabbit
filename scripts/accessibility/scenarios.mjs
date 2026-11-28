import {
  settingsScenarios,
  settingsExtraScenarios,
  settingsFixture,
} from "../screenshots/settings-fixtures.mjs";
import { cases as editorCases } from "../verify-note-editor-screenshots.mjs";
import { cases as stickyCases } from "../verify-sticky-screenshots.mjs";
import { cases as tackCases } from "../verify-tack-screenshots.mjs";
import { cases as linkCases } from "../verify-links-screenshots.mjs";
import { cases as captureCases } from "../verify-note-capture-screenshots.mjs";
import { cases as downloadCases } from "../verify-download-sheets.mjs";
import { activate, inspectFocus, reach, type } from "./keyboard.mjs";
import { moduleScenarios } from "./modules.mjs";
import { contextFixture } from "../screenshots/context-fixtures.mjs";
import { cases as shortcutCases } from "../capture-shortcuts.mjs";
import { cases as errorCases } from "../verify-download-errors.mjs";
import { disclosureScenarios } from "./disclosures.mjs";
import { largeScenarios } from "./large.mjs";

// M11 moved Settings into its own native window. Mount that production entry
// with the existing synthetic sync state rather than expecting the tray IPC to
// create a second browser page inside the preview.
function inSettings(value) {
  return {
    ...value,
    entry: "settings.html",
    surface: "settings",
    label: "settings",
    viewport: { width: 980, height: 720 },
    fixture(...args) {
      const base = settingsFixture(...args),
        fixture = value.fixture(...args);
      return { ...base, ...fixture, responses: { ...base.responses, ...fixture.responses } };
    },
  };
}
async function notesSettings(page) {
  await page.getByRole("heading", { level: 1, name: "General", exact: true }).waitFor();
  await activate(
    page,
    page
      .getByRole("navigation", { name: "Settings sections" })
      .getByRole("button", { name: "Notes & Tack", exact: true }),
  );
  await page.locator(".tack-settings .note-sync").waitFor();
}

export const scenarios = [
  ...largeScenarios,
  ...disclosureScenarios,
  ...moduleScenarios,
  ...settingsScenarios.map((value) => ({
    ...value,
    group: "settings",
    async prepare(page) {
      const title = [
        "General",
        "Island",
        "Widgets",
        "Downloads",
        "Notes & Tack",
        "Clipboard",
        "Files",
        "Shortcuts",
        "Privacy & about",
        "Live activities",
      ][settingsScenarios.indexOf(value)];
      await page.getByRole("heading", { level: 1, name: "General", exact: true }).waitFor();
      if (title === "Live activities") {
        await activate(
          page,
          page
            .getByRole("navigation", { name: "Settings sections" })
            .getByRole("button", { name: "Island", exact: true }),
        );
        await activate(page, page.getByRole("button", { name: "Live activities", exact: true }));
      } else if (title !== "General")
        await activate(
          page,
          page
            .getByRole("navigation", { name: "Settings sections" })
            .getByRole("button", { name: title, exact: true }),
        );
      await page.getByRole("heading", { level: 1, name: title, exact: true }).waitFor();
    },
  })),
  ...editorCases.map((value) => ({
    ...(value.name.startsWith("notes-state-") ? inSettings(value) : value),
    group: "notes-editor",
    async prepare(page) {
      const mode = value.name.slice("notes-".length);
      if (mode.startsWith("state-")) {
        await notesSettings(page);
      } else if (["conflict", "deleted", "reminder-conflict"].includes(mode)) {
        await activate(page, page.getByRole("button", { name: "Review conflicts", exact: true }));
        await page.locator(".note-conflict-version").first().waitFor();
      } else {
        await activate(page, page.getByRole("button", { name: "Launch checklist", exact: true }));
        await page.locator(".note-editor-ref").waitFor();
        if (mode === "reminders")
          await activate(page, page.getByRole("button", { name: "Edit reminders" }));
        if (mode === "history")
          await activate(page, page.getByRole("button", { name: "History", exact: true }));
      }
    },
  })),
  ...stickyCases.map((value) => ({
    ...value,
    group: "sticky",
    ...(value.name === "sticky-wide-menu"
      ? {
          async afterCapture(page) {
            const popup = page.getByRole("dialog", { name: "Sticky note options", exact: true });
            await page.keyboard.press("Tab");
            await popup.waitFor({ state: "detached" });
            assert((await page.evaluate(inspectFocus)).indicatorExposure?.anyExposed);
            const trigger = page.getByRole("button", { name: "Sticky note options", exact: true });
            await activate(page, trigger);
            await page.getByRole("button", { name: "Open full editor", exact: true }).waitFor();
            await page.waitForFunction(
              () => globalThis.document.activeElement?.textContent === "Open full editor",
            );
            await page.keyboard.press("Escape");
            await popup.waitFor({ state: "detached" });
            assert(await trigger.evaluate((el) => el === globalThis.document.activeElement));
            await page.keyboard.press("Enter");
            await activate(page, page.getByRole("button", { name: "Add note text", exact: true }));
            const body = page.getByRole("textbox", { name: "Note body", exact: true });
            await body.waitFor();
            await page.waitForFunction(() =>
              globalThis.document.activeElement?.matches(".sticky-body-input"),
            );
            assert(await body.evaluate((el) => el === globalThis.document.activeElement));
            return { tabDismissed: true, escapeRestoredTrigger: true, addTextFocusedEditor: true };
          },
        }
      : {}),
    async prepare(page) {
      await page.getByRole("button", { name: "Close sticky note", exact: true }).waitFor();
      if (value.name === "sticky-wide-menu") {
        await activate(
          page,
          page.getByRole("button", { name: "Sticky note options", exact: true }),
        );
      } else if (value.name === "sticky-decision") {
        await activate(page, page.getByRole("button", { name: "Close sticky note", exact: true }));
        await page.getByRole("alertdialog", { name: "Keep your sticky draft" }).waitFor();
      }
    },
  })),
  ...tackCases.map((value) => ({
    ...(value.name === "tack-settings" ? inSettings(value) : value),
    group: "tack-connect",
    async prepare(page) {
      const mode = value.name.slice("tack-".length);
      if (mode === "settings") return notesSettings(page);
      await activate(
        page,
        page.getByRole("button", {
          name: ["workspace", "labels", "upload", "readonly"].includes(mode)
            ? "Tack settings"
            : "Connect Tack",
          exact: true,
        }),
      );
      await page.getByRole("dialog").waitFor();
      if (["recovery", "signin", "narrow", "error"].includes(mode))
        await type(page, page.getByLabel("Password", { exact: true }), "sample-demo-42");
      if (["recovery", "error"].includes(mode)) {
        await activate(page, page.getByRole("button", { name: "Sign in", exact: true }));
        if (mode === "recovery")
          await page.getByRole("heading", { name: "Save your recovery code" }).waitFor();
        else await page.getByRole("alert").filter({ hasText: "limited attempts" }).waitFor();
      }
      if (mode === "labels") {
        await activate(
          page,
          page.getByRole("switch", { name: "Only cards with a label", exact: true }),
        );
        await type(page, page.getByLabel("Labels to show", { exact: true }), "nabbit, ideas");
      }
      if (mode === "readonly")
        await activate(page, page.getByRole("radio", { name: /Client project/ }), "Space");
    },
  })),
  ...linkCases.map((value) => ({
    ...value,
    group: "links",
    fixture(...args) {
      const fixture = value.fixture(...args);
      if (["links-clipboard", "links-video"].includes(value.name)) {
        const context = contextFixture(value.name === "links-video" ? "video" : "link");
        // The current clipboard action row is driven by the native classifier.
        fixture.data.clipboard = context.data.clipboard;
        fixture.responses.clipboard_context = context.responses.clipboard_context;
      }
      return fixture;
    },
    async prepare(page) {
      const mode = value.name.slice("links-".length);
      if (mode === "island") {
        await page.getByRole("textbox", { name: "Note title", exact: true }).waitFor();
        await activate(page, page.getByRole("button", { name: /^Links \d+$/ }));
      }
      if (mode.startsWith("import")) {
        await page.getByRole("dialog", { name: "Import bookmarks", exact: true }).waitFor();
        if (mode === "import-error") await page.getByRole("alert").waitFor();
        else {
          const button = page.getByRole("button", {
            name: mode === "import-readonly" ? "Import 0 links" : "Import 1,364 links",
            exact: true,
          });
          await button.waitFor();
          if (mode === "import-result") {
            await activate(page, button);
            await page.getByRole("heading", { name: "Imported 1,364 links" }).waitFor();
          }
        }
      } else if (["clipboard", "video"].includes(mode))
        await page.getByRole("region", { name: "Copied link actions" }).waitFor();
      else {
        await page.getByRole("region", { name: "Saved links" }).waitFor();
        if (mode === "selected") {
          await activate(page, page.getByRole("checkbox", { name: /Select Atoll/ }), "Space");
          await activate(page, page.getByRole("checkbox", { name: /Select Fraunces/ }), "Space");
        }
      }
    },
  })),
  ...captureCases.map((value) => ({
    ...value,
    group: "quick-capture",
    async prepare(page) {
      const mode = value.name;
      if (mode === "compact-saved") {
        await page.locator('[data-island-state="live"]').waitFor();
        await page.keyboard.press("Alt+Space");
        await page.locator('[data-island-state="expanded"]').waitFor();
        await page.getByRole("navigation", { name: "Island modules" }).waitFor();
        await page.getByRole("heading", { level: 1 }).waitFor();
        return;
      }
      const input = page.getByRole("textbox", { name: "Note title", exact: true });
      await input.waitFor();
      if (mode === "island-readonly") {
        await page.getByText("Read-only workspace. Your capture is preserved.").waitFor();
        return;
      }
      await page.locator("[data-note-capture]:enabled").waitFor();
      if (mode !== "island-empty")
        await type(
          page,
          input,
          mode === "island-references"
            ? "@alice +nabbit Ship tomorrow 9am #nabbit !now"
            : "Ship beta build tomorrow 9am #nabbit !now",
        );
      if (mode === "island-error") {
        await page.keyboard.press("Enter");
        await page.getByRole("alert").waitFor();
      }
      if (["tray-editor", "tray-checklist"].includes(mode)) {
        await page.keyboard.press(mode === "tray-checklist" ? "Shift+Enter" : "Tab");
        await page.getByRole("dialog", { name: "Note editor", exact: true }).waitFor();
      }
    },
  })),
  ...downloadCases.map((value) => ({
    ...value,
    group: "download-sheet",
    async prepare(page) {
      const mode = value.name.slice("sheet-".length);
      await page
        .locator(`[data-sheet="${mode === "options-advanced" ? "options" : mode}"]`)
        .waitFor();
      if (mode === "options-advanced") {
        await activate(page, page.getByText("Advanced", { exact: true }));
        await reach(page, page.getByLabel("Signed-in videos", { exact: true }));
        await page.keyboard.press("Home");
        await page.keyboard.press("ArrowDown");
        await type(page, page.getByLabel("Speed limit", { exact: true }), "2M");
      } else if (mode === "trim") {
        await reach(page, page.getByLabel("Trim start handle"));
        await page.keyboard.press("ArrowRight");
      } else if (mode === "playlist")
        await type(page, page.getByLabel("Range", { exact: true }), "1–5");
    },
  })),
  ...settingsExtraScenarios.map((value) => ({
    ...value,
    group: "settings-extra",
    async prepare(page) {
      const base = settingsScenarios.find((base) => value.name.startsWith(`${base.name}-`));
      await scenarios.find((scenario) => scenario.name === base.name).prepare(page);
      if (value.name.endsWith("save-failed")) {
        await type(
          page,
          page.getByRole("textbox", { name: "Output folder", exact: true }),
          "D:\\Owned fixtures\\Retry downloads",
        );
        await page.keyboard.press("Tab");
        await page
          .getByRole("alert")
          .filter({ hasText: "Owned settings database unavailable" })
          .waitFor();
      }
      if (value.name.endsWith("clear-confirmation")) {
        await activate(
          page,
          page.getByRole("button", { name: "Clear clipboard history", exact: true }),
        );
        await page.getByRole("group", { name: "Confirm clearing clipboard history" }).waitFor();
      }
      if (value.name.endsWith("statement"))
        await activate(page, page.getByText("Privacy statement", { exact: true }));
      if (value.name.endsWith("pin-editor")) {
        await activate(page, page.getByRole("button", { name: "Add pin…", exact: true }));
        await page.getByRole("form", { name: "Add pin", exact: true }).waitFor();
      }
      if (value.name.endsWith("integrations"))
        await reach(
          page,
          page.getByRole("button", { name: "Save integration options", exact: true }),
        );
      if (value.name.endsWith("bottom"))
        await reach(
          page,
          page.getByRole("button", { name: "Change Act on selected text", exact: true }),
        );
    },
  })),
  ...shortcutCases.map((value) => ({
    ...value,
    group: "shortcut-recorder",
    async prepare(page) {
      await page.getByRole("heading", { level: 1, name: "General", exact: true }).waitFor();
      await activate(
        page,
        page
          .getByRole("navigation", { name: "Settings sections" })
          .getByRole("button", { name: "Shortcuts", exact: true }),
      );
      const mode = value.name.slice("shortcuts-".length);
      if (["recording", "error"].includes(mode)) {
        const title =
          mode === "recording" ? "Open or close the island" : "Download link on clipboard";
        await activate(
          page,
          page.getByRole("button", { name: `Change ${title}`, exact: true }),
          "Space",
        );
        const field = page.getByRole("textbox", { name: "Shortcut combination", exact: true });
        await field.and(page.locator(":enabled")).waitFor();
        await reach(page, field);
        await page.keyboard.press("Control+Alt+F9");
        if (mode === "error") {
          await activate(page, page.getByRole("button", { name: "Save shortcut", exact: true }));
          await page.locator('input[aria-invalid="true"]').waitFor();
        }
      } else if (mode === "other")
        await reach(
          page,
          page.getByRole("button", { name: "Change Act on selected text", exact: true }),
        );
    },
  })),
  ...errorCases.map((value) => ({
    ...value,
    group: "download-errors",
    async prepare(page) {
      if (value.surface === "island")
        await page.getByRole("button", { name: "Fix", exact: true }).waitFor();
      else {
        await page.locator(".download-failure-message h4").waitFor();
        if (value.name === "error-acknowledged") {
          await activate(page, page.getByRole("button", { name: "OK", exact: true }));
          await page.getByRole("button", { name: "Show fix", exact: true }).waitFor();
        }
      }
    },
  })),
];

// These fixture modules are shared with the existing screenshot suites. Their
// keyboard journeys are added here explicitly, never by reusing mouse setup.
export { activate, type };
import assert from "node:assert/strict";
