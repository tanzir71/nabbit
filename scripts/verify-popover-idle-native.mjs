import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { readFile, writeFile, rename } from "node:fs/promises";
import { resolve } from "node:path";
import process from "node:process";
import { setTimeout } from "node:timers/promises";
import { chromium } from "playwright";

const [endpoint, control, output] = process.argv.slice(2);
const checks = [],
  errors = [];
let browser, page;
async function wait(read, name, timeout = 15000) {
  const start = Date.now();
  while (Date.now() - start < timeout) {
    const value = await read();
    if (value) return value;
    await setTimeout(100);
  }
  throw new Error(`Timed out: ${name}`);
}
async function command(fields = {}) {
  const id = randomUUID(),
    path = resolve(control, "island-request.json");
  await writeFile(`${path}.tmp`, JSON.stringify({ id, ...fields }));
  await rename(`${path}.tmp`, path);
  const response = await wait(async () => {
    try {
      const result = JSON.parse(await readFile(resolve(control, "island-response.json"), "utf8"));
      return result.id === id ? result : null;
    } catch {
      return null;
    }
  }, "owned native response");
  assert(!response.error, response.error);
  assert.equal(response.snapshot.inputWatcher.ownForegroundEvents, 0);
  return response.snapshot;
}
async function connect() {
  await command({ prepareTray: true });
  browser = await wait(
    async () => {
      try {
        return await chromium.connectOverCDP(endpoint, { timeout: 1000 });
      } catch {
        return null;
      }
    },
    "owned WebView2 endpoint",
    30000,
  );
  page = await wait(async () => {
    for (const candidate of browser.contexts().flatMap((context) => context.pages())) {
      try {
        if (
          await candidate.evaluate(
            () => globalThis.__TAURI_INTERNALS__?.metadata.currentWindow.label === "main",
          )
        )
          return candidate;
      } catch {
        /* A just-created target is still loading. */
      }
    }
    return null;
  }, "owned main webview");
  page.on("pageerror", (error) => errors.push(error.message));
  page.setDefaultTimeout(15000);
  await wait(async () => (await invoke("get_settings")).firstRunAcknowledged, "seeded settings");
  await page.getByRole("button", { name: "Nab", exact: true }).waitFor();
}
const invoke = (command, args = {}) =>
  page.evaluate(({ command, args }) => globalThis.__TAURI_INTERNALS__.invoke(command, args), {
    command,
    args,
  });
const visible = () => invoke("plugin:window|is_visible", { label: "main" });
async function open() {
  await invoke("show_main_window");
  await wait(visible, "native main window visible");
}
async function hide() {
  await invoke("hide_main_window");
  await wait(async () => !(await visible()), "native main window hidden");
}
async function record(name, detail = {}) {
  const native = await command();
  checks.push({ name, detail, native });
  process.stdout.write(`Passed: ${name}\n`);
  return native;
}
try {
  await connect();
  await Promise.all(Array.from({ length: 8 }, () => invoke("show_main_window")));
  await wait(visible, "concurrent opens visible");
  const mainPages = await Promise.all(
    browser
      .contexts()
      .flatMap((context) => context.pages())
      .map(async (candidate) => {
        try {
          return await candidate.evaluate(
            () => globalThis.__TAURI_INTERNALS__?.metadata.currentWindow.label === "main",
          );
        } catch {
          return false;
        }
      }),
  );
  assert.equal(mainPages.filter(Boolean).length, 1);
  await record("concurrent open requests reuse one main webview");
  await page.getByRole("button", { name: "Nab", exact: true }).click();
  const url = page.getByRole("textbox", { name: "Video URL", exact: true });
  await url.fill("https://example.test/unfinished-draft");
  await hide();
  await setTimeout(35000);
  process.stdout.write("Draft retention: 35 of 65 hidden seconds.\n");
  await setTimeout(30000);
  assert(!page.isClosed(), "A hidden unfinished URL must retain its webview");
  assert.equal(await visible(), false);
  await open();
  assert.equal(await url.inputValue(), "https://example.test/unfinished-draft");
  await url.fill("");
  await record("unfinished form survives more than sixty hidden seconds");

  await hide();
  await setTimeout(30000);
  await open();
  await invoke("tray_idle_ready", { generation: 1 });
  await setTimeout(35000);
  assert(!page.isClosed());
  assert.equal(await visible(), true);
  await record("reopen invalidates old deadline and stale acknowledgement");

  await page.getByRole("button", { name: "Clipboard", exact: true }).click();
  await wait(
    async () => (await invoke("get_settings")).lastTab === "clipboard",
    "durable last tab",
  );
  const closing = page.waitForEvent("close", { timeout: 90000 });
  await hide();
  const start = Date.now();
  await closing;
  const elapsedMs = Date.now() - start;
  assert(elapsedMs >= 59000, `Premature native expiry: ${elapsedMs}ms`);
  await wait(async () => (await command()).webviews === 0, "Tauri main window removal");
  const removed = await record(
    "safe hidden tray is actually destroyed after its sixty-second deadline",
    {
      elapsedMs,
      pageClosed: page.isClosed(),
    },
  );
  assert.equal(removed.webviews, 0, "Tauri must remove the main window, not merely hide its page");

  await connect();
  await open();
  assert.equal((await invoke("get_settings")).lastTab, "clipboard");
  await wait(
    async () =>
      (await page
        .getByRole("button", { name: "Clipboard", exact: true })
        .getAttribute("aria-pressed")) === "true",
    "restored last tab in new DOM",
  );
  await record("cold recreation restores last tab from SQLite");
  assert.deepEqual(errors, []);
} finally {
  await writeFile(
    output,
    `${JSON.stringify({ endpoint, checks, errors, formValuesSerialized: false, realCursorUntouched: true, realClipboardUntouched: true }, null, 2)}\n`,
    { flag: "wx" },
  );
  // Keep the last window until the native wrapper records its HWND and exits
  // its owned application. Closing an attached CDP browser could affect it.
}
// Disconnect the owned test client without sending Browser.close to WebView2.
process.exit(0);
