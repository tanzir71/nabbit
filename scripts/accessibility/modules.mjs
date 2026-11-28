import assert from "node:assert/strict";
import { fixtureData } from "../screenshots/fixtures.mjs";
import { clipboardFixture } from "../screenshots/clipboard-fixtures.mjs";
import { contextFixture } from "../screenshots/context-fixtures.mjs";
import { filesFixture } from "../screenshots/files-fixtures.mjs";
import { mediaFixture } from "../screenshots/media-fixtures.mjs";
import { timerFixture } from "../screenshots/timer-fixtures.mjs";
import { powerFixture } from "../screenshots/power-fixtures.mjs";
import { privacyFixture } from "../screenshots/privacy-fixtures.mjs";
import { toolsFixture } from "../screenshots/tools-fixtures.mjs";
import { mediaToolsFixture } from "../screenshots/media-tools-fixtures.mjs";
import { imageDocumentFixture } from "../screenshots/image-document-fixtures.mjs";
import { activate, inspectFocus, reach, type } from "./keyboard.mjs";

function surface(group, mode, fixture, prepare, kind = "island") {
  return {
    name: `${group}-${mode}`,
    group,
    entry: kind === "island" ? "island.html" : "index.html",
    ...(kind === "media-sheet" ? { query: "?media-sheet" } : {}),
    surface: kind,
    label: kind === "tray" ? "main" : kind,
    viewport:
      kind === "island"
        ? { width: 720, height: 520 }
        : kind === "media-sheet"
          ? { width: 640, height: 840 }
          : { width: 496, height: 760 },
    fixture: () => fixture(mode),
    prepare: (page) => prepare(page, mode),
    ...(group === "files" && mode === "pin-peek"
      ? {
          async afterCapture(page) {
            const popup = page.getByRole("dialog", { name: "Invoices recent items", exact: true });
            await page.keyboard.press("Tab");
            await popup.waitFor({ state: "detached" });
            let focus = await page.evaluate(inspectFocus);
            assert(
              focus.indicatorExposure?.anyExposed,
              "Focus leaving the preview must be exposed",
            );
            const pin = page.getByRole("button", { name: /^Invoices / });
            await activate(page, pin);
            const close = popup.getByRole("button", { name: "Close", exact: true });
            await page.waitForFunction(() =>
              globalThis.document.activeElement?.matches(".files-peek-close"),
            );
            assert(await close.evaluate((el) => el === globalThis.document.activeElement));
            await page.keyboard.press("Escape");
            await popup.waitFor({ state: "detached" });
            assert(await pin.evaluate((el) => el === globalThis.document.activeElement));
            await page.keyboard.press("Enter");
            await close.waitFor();
            await page.waitForFunction(() =>
              globalThis.document.activeElement?.matches(".files-peek-close"),
            );
            await page.keyboard.press("Shift+Tab");
            await popup.waitFor({ state: "detached" });
            focus = await page.evaluate(inspectFocus);
            assert(
              focus.indicatorExposure?.anyExposed,
              "Reverse exit must not focus covered controls",
            );
            return { tabDismissed: true, escapeRestoredPin: true, reverseTabDismissed: true };
          },
        }
      : {}),
  };
}
async function module(page, name) {
  await activate(
    page,
    page
      .getByRole("navigation", { name: "Island modules" })
      .getByRole("button", { name, exact: true }),
  );
}
async function morph(page) {
  await page.locator(".island-morph").waitFor();
}
export const moduleScenarios = [
  {
    ...surface(
      "island",
      "error-compact",
      () => {
        const fixture = powerFixture("idle");
        fixture.failures = {
          island_toggle_keyboard: "The keyboard request could not be completed.",
        };
        return fixture;
      },
      async (page) => {
        await page.waitForFunction(
          () => !globalThis.document.querySelector(".island-morph").dataset.bootstrapping,
        );
        await page.keyboard.press("Alt+Space");
        await page
          .getByRole("alert")
          .filter({ hasText: "The keyboard request could not be completed." })
          .waitFor();
      },
    ),
    async validate(page) {
      const pill = await page.locator(".island-morph").boundingBox();
      const alert = await page.getByRole("alert").boundingBox();
      assert(
        pill.width === 400 && alert.y >= pill.y && alert.y + alert.height <= pill.y + pill.height,
      );
    },
    async afterCapture(page) {
      await activate(page, page.getByRole("button", { name: "Dismiss", exact: true }));
      await page.locator('[data-island-state="idle"]').waitFor();
      return { dismissalRestoredOriginalCompactState: true };
    },
  },
  {
    ...surface(
      "island",
      "error-feedback",
      () => {
        const fixture = powerFixture("idle");
        fixture.responses.get_island_surface.state = "expanded";
        fixture.failures = {
          island_open_settings: "Settings could not be opened. Try again from the tray.",
        };
        return fixture;
      },
      async (page) => {
        await activate(page, page.getByRole("button", { name: "Settings", exact: true }));
        await page.getByRole("alert").waitFor();
      },
    ),
    async validate(page) {
      const pill = await page.locator(".island-morph").boundingBox();
      const alert = await page.getByRole("alert").boundingBox();
      assert(
        alert.x >= pill.x &&
          alert.y >= pill.y &&
          alert.x + alert.width <= pill.x + pill.width &&
          alert.y + alert.height <= pill.y + pill.height,
        "Error feedback must be within the native island hit rectangle",
      );
    },
  },
  ...[
    "all",
    "Text",
    "Links",
    "Images",
    "Files",
    "Pinned",
    "empty",
    "error",
    "scroll",
    "context",
  ].map((mode) =>
    surface(
      "clipboard",
      mode.toLowerCase(),
      () => clipboardFixture(mode),
      async (page) => {
        await module(page, "Clipboard");
        await page.getByRole("combobox", { name: "Search clipboard", exact: true }).waitFor();
        if (["Text", "Links", "Images", "Files", "Pinned"].includes(mode))
          await activate(
            page,
            page
              .getByRole("group", { name: "Clipboard filters" })
              .getByRole("button", { name: mode, exact: true }),
          );
        if (mode === "error") await page.getByRole("alert").waitFor();
        if (mode === "scroll") {
          await reach(page, page.getByRole("combobox", { name: "Search clipboard", exact: true }));
          await page.keyboard.press("End");
          await page.locator('[data-clipboard-id="extra-79"][aria-selected="true"]').waitFor();
        }
      },
    ),
  ),
  ...["expanded", "peek", "compact", "paused", "no-timeline", "empty", "error"].map((mode) =>
    surface("media", mode, mediaFixture, async (page) => {
      if (!["compact", "peek"].includes(mode)) await module(page, "Media");
      await morph(page);
      if (["empty", "error"].includes(mode))
        await page.getByText("Nothing playing", { exact: true }).waitFor();
      else if (mode !== "compact")
        await page
          .getByText(mode === "no-timeline" ? "Live radio" : "Night Drive", { exact: true })
          .waitFor();
    }),
  ),
  ...[
    "running",
    "peek",
    "compact",
    "paused",
    "ending",
    "ended",
    "break",
    "idle",
    "custom",
    "unavailable",
  ].map((mode) =>
    surface("timer", mode, timerFixture, async (page) => {
      if (!["compact", "peek"].includes(mode)) await module(page, "Timer");
      await morph(page);
      if (mode !== "compact") await page.locator(".focus-titles").waitFor();
      if (mode === "custom") {
        await activate(page, page.getByRole("button", { name: "Custom", exact: true }));
        await page.getByRole("form", { name: "Custom timer" }).waitFor();
      }
    }),
  ),
  ...["charging", "unplugged", "low", "full", "unknown", "split", "peek", "idle"].map((mode) =>
    surface("power", mode, powerFixture, morph),
  ),
  ...["mic", "camera", "both", "long", "off", "split", "peek"].map((mode) =>
    surface("privacy", mode, privacyFixture, morph),
  ),
  ...[
    "files-top",
    "files-pins",
    "pin-peek",
    "pin-actions",
    "pin-edit",
    "pin-search",
    "pin-missing",
    "move-to",
    "move-confirm",
    "moved-compact",
    "moved-peek",
    "download-done",
  ].map((mode) =>
    surface("files", mode, filesFixture, async (page) => {
      if (mode.startsWith("moved") || mode === "download-done") return morph(page);
      await module(page, "Files");
      await page.getByRole("button", { name: /^Invoices / }).waitFor();
      if (mode === "pin-peek")
        await activate(page, page.getByRole("button", { name: /^Invoices / }));
      if (["pin-actions", "pin-edit"].includes(mode)) {
        await activate(
          page,
          page.getByRole("button", { name: "Actions for Invoices", exact: true }),
        );
        if (mode === "pin-edit") {
          await activate(page, page.getByRole("button", { name: "Edit", exact: true }));
          await page.getByRole("button", { name: "Save pin", exact: true }).waitFor();
        }
      }
      if (mode === "pin-search") {
        await type(page, page.getByRole("searchbox", { name: "Find a pin" }), "Archive reports");
        await page.getByRole("button", { name: /^Archive reports / }).waitFor();
      }
      if (mode.startsWith("move")) {
        await activate(page, page.getByRole("button", { name: /Select hero-mock/ }));
        await activate(page, page.getByRole("button", { name: "Move to…", exact: true }));
        if (mode === "move-confirm") {
          await activate(
            page,
            page
              .getByRole("region", { name: "Move to folder" })
              .getByRole("button", { name: "Invoices", exact: true }),
          );
          await page.getByRole("button", { name: "Confirm copy", exact: true }).waitFor();
        }
      }
    }),
  ),
  ...[
    "result-compact",
    "running-compact",
    "result-peek",
    "failed-peek",
    "search-pdf",
    "search-tool",
    "tool-sheet",
    "tool-handoff-error",
    "queue-completed",
    "queue-cancelled",
  ].map((mode) =>
    surface(
      "tools",
      mode,
      () => {
        const fixture = toolsFixture(mode);
        if (mode.startsWith("tool-")) fixture.responses.tool_open_media_sheet = null;
        if (mode === "tool-handoff-error")
          fixture.failures = { tool_open_media_sheet: "Owned review window unavailable" };
        return fixture;
      },
      async (page) => {
        await morph(page);
        if (mode.startsWith("search") || mode.startsWith("tool-")) {
          await activate(page, page.getByRole("button", { name: "Search", exact: true }));
          await type(
            page,
            page.getByRole("combobox"),
            mode === "search-pdf" ? "pdf" : mode.startsWith("tool-") ? "jpg" : "mp4",
          );
          await page.getByRole("option").first().waitFor();
          if (mode.startsWith("tool-")) {
            await reach(page, page.getByRole("combobox"));
            await page.keyboard.press("ArrowDown");
            await page.keyboard.press("Enter");
            // The current review form lives in the owned media-sheet window.
            // This explicit action covers the handoff; file-tools-* walks that
            // production entry with its synthetic input.
            await page.waitForFunction(() =>
              globalThis.__NABBIT_CAPTURE__
                .snapshot()
                .calls.some((call) => call.command === "tool_open_media_sheet"),
            );
            if (mode === "tool-handoff-error")
              await page
                .getByRole("alert")
                .filter({ hasText: "Owned review window unavailable" })
                .waitFor();
            else await page.locator(".tool-sheet").waitFor({ state: "detached" });
          }
        } else if (mode.startsWith("queue")) {
          await module(page, "Files");
          await page.getByRole("region", { name: "Tool jobs" }).waitFor();
        }
      },
    ),
  ),
  ...[
    "link",
    "video",
    "json",
    "image",
    "files",
    "path",
    "text-menu",
    "case",
    "lines",
    "encoding",
    "selection",
    "selected-link",
    "blocked",
    "error",
  ].map((mode) =>
    surface(
      "context",
      mode,
      contextFixture,
      async (page) => {
        await page.getByRole("textbox", { name: "Search clipboard", exact: true }).waitFor();
        if (["text-menu", "case", "lines", "encoding"].includes(mode))
          await activate(page, page.getByRole("button", { name: "Text tools", exact: true }));
        if (["case", "lines", "encoding"].includes(mode))
          await activate(
            page,
            page.getByRole("menuitem", {
              name: {
                case: "Change case",
                lines: "Trim, sort or dedupe lines",
                encoding: "Encode or decode",
              }[mode],
              exact: true,
            }),
          );
        if (mode === "error") await page.getByRole("alert").waitFor();
        else if (mode === "blocked")
          await page
            .getByRole("group", { name: "Clipboard items", exact: true })
            .getByRole("button")
            .first()
            .waitFor();
        else await page.locator(".clipboard-context").waitFor();
      },
      "tray",
    ),
  ),
  ...[
    "fit",
    "fast",
    "no-gpu",
    "custom",
    "advanced",
    "audio-fit",
    "mp4",
    "trim",
    "audio",
    "gif",
    "webp",
    "strip",
    "choose",
    "error",
    "running",
  ].map((mode) =>
    surface(
      "media-tools",
      mode,
      mediaToolsFixture,
      async (page) => {
        if (mode === "running") return morph(page);
        await page.locator(".media-header h1").waitFor();
        if (mode === "error") await page.getByRole("alert").waitFor();
        if (mode === "fast")
          await activate(page, page.getByRole("button", { name: "Fast · GPU (h264_qsv)" }));
        if (mode === "custom") {
          await activate(page, page.getByRole("button", { name: "Custom…" }));
          await type(page, page.getByLabel("Maximum size (MB)"), "18");
        }
        if (["advanced", "gif", "audio"].includes(mode))
          await activate(page, page.locator(".media-advanced summary"));
        if (mode === "advanced") {
          await activate(page, page.getByRole("switch", { name: "Use a section" }));
          await type(page, page.getByLabel("Start", { exact: true }), "0:10.0");
          await type(page, page.getByLabel("End", { exact: true }), "1:10.0");
        }
      },
      mode === "running" ? "island" : "media-sheet",
    ),
  ),
  ...[
    "convert",
    "advanced",
    "smaller",
    "fit",
    "codec",
    "choose",
    "merge",
    "split",
    "render",
    "pdf",
    "ocr",
    "decode",
    "encode",
  ].map((mode) =>
    surface(
      "file-tools",
      mode,
      imageDocumentFixture,
      async (page) => {
        await page.locator(".media-header h1").waitFor();
        if (mode === "advanced") await activate(page, page.locator("details summary"));
        if (["split", "render"].includes(mode)) {
          await page.getByText("7 pages", { exact: true }).waitFor();
          await activate(page, page.getByLabel("Page ranges", { exact: true }), "Space");
          await type(page, page.getByLabel("Ranges", { exact: true }), "1-3, 5-7");
        }
        if (mode === "codec")
          await page.getByRole("button", { name: "Get HEIF extension" }).waitFor();
      },
      "media-sheet",
    ),
  ),
  ...["downloads", "clipboard", "first-run"].map((mode) =>
    surface(
      "tray",
      mode,
      () => {
        const data = fixtureData(mode === "clipboard" ? "tray-clipboard" : "tray-downloads");
        if (mode === "first-run") data.settings.firstRunAcknowledged = false;
        return { data };
      },
      async (page) => {
        if (mode === "first-run")
          await page.getByRole("button", { name: "Acknowledge", exact: true }).waitFor();
        else if (mode === "clipboard")
          await page.getByRole("textbox", { name: "Search clipboard", exact: true }).waitFor();
        else
          await page
            .getByRole("heading", { name: "Creative Commons sample", exact: true })
            .waitFor();
      },
      "tray",
    ),
  ),
];
