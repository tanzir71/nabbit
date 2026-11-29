import assert from "node:assert/strict";
import { createHash, randomUUID } from "node:crypto";
import { mkdir, readFile, writeFile, rename } from "node:fs/promises";
import { dirname, resolve } from "node:path";
import process from "node:process";
import { setTimeout } from "node:timers/promises";
import { chromium } from "playwright";
import { reach } from "./accessibility/keyboard.mjs";

const [endpoint, cursorPath, folder, prefix] = process.argv.slice(2);
assert(/^v7[25]-[a-z0-9-]+$/.test(prefix));
const hash = (bytes) => createHash("sha256").update(bytes).digest("hex");
const checks = [],
  captures = [],
  errors = [];
const browser = await chromium.connectOverCDP(endpoint);
let page;
async function wait(read, name) {
  for (let attempt = 0; attempt < 240; attempt++) {
    const value = await read();
    if (value) return value;
    await setTimeout(50);
  }
  throw new Error(`Timed out: ${name}`);
}
const invoke = (command, args = {}) =>
  page.evaluate(({ command, args }) => globalThis.__TAURI_INTERNALS__.invoke(command, args), {
    command,
    args,
  });
const snapshot = () => invoke("get_island_snapshot");
async function record(name, detail = {}) {
  const native = await snapshot();
  assert(
    native.keyboard.injectedFocus,
    "Never route these tests through the user's foreground window",
  );
  assert.equal(native.inputWatcher.ownForegroundEvents, 0);
  checks.push({ name, detail, native });
  return native;
}
async function capture(name) {
  await page.evaluate(() => globalThis.document.fonts.ready);
  const bytes = await page.screenshot({
    scale: "device",
    caret: "hide",
    animations: "disabled",
    omitBackground: true,
  });
  const file = `${prefix}-${name}.png`;
  await writeFile(resolve(folder, file), bytes, { flag: "wx" });
  assert(bytes.length <= 300000);
  captures.push({
    file,
    sha256: hash(bytes),
    bytes: bytes.length,
    appearance: await page.evaluate(() => ({
      width: globalThis.innerWidth,
      height: globalThis.innerHeight,
      scale: globalThis.devicePixelRatio,
    })),
  });
}
try {
  page = await wait(
    () =>
      browser
        .contexts()
        .flatMap((context) => context.pages())
        .find((candidate) => candidate.url().includes("island.html")),
    "owned island page",
  );
  page.setDefaultTimeout(12000);
  page.on("pageerror", (error) => errors.push(error.message));
  assert.equal(
    await page.evaluate(() => globalThis.__TAURI_INTERNALS__.metadata.currentWindow.label),
    "island",
  );
  const initial = await wait(async () => {
    const state = await snapshot();
    return state.input[0]?.source === "web" && state.input[0].hitrect.w === 696 && state;
  }, "actual release hit rectangle");
  assert(initial.keyboard.injectedFocus, "The acceptance-only focus provider is required");
  const placement = initial.hosts[0].placement;
  await writeFile(
    `${cursorPath}.a11y`,
    JSON.stringify({
      x: placement.bounds.x + 360 * placement.renderScale,
      y: placement.bounds.y + 24 * placement.renderScale,
      leftDown: false,
    }),
  );
  await rename(`${cursorPath}.a11y`, cursorPath);
  const entry = await page.evaluate(async () => {
    const url = globalThis.document.querySelector('script[type="module"]').src;
    return {
      file: new globalThis.URL(url).pathname.split("/").pop(),
      bytes: Array.from(new Uint8Array(await (await globalThis.fetch(url)).arrayBuffer())),
    };
  });
  assert.equal(
    hash(new Uint8Array(entry.bytes)),
    hash(await readFile(resolve("dist/assets", entry.file))),
  );
  const cdp = await page.context().newCDPSession(page);
  const ax = async () =>
    (await cdp.send("Accessibility.getFullAXTree")).nodes.filter((node) => !node.ignored);
  const names = (tree, role) =>
    tree.filter((node) => node.role?.value === role).map((node) => node.name?.value ?? "");
  let tree = await wait(async () => {
    const tree = await ax();
    return names(tree, "heading").includes("Nab") && tree;
  }, "native accessibility headings");
  assert(names(tree, "main").includes("Nabbit island"));
  for (const name of ["Nab", "Notes", "Clipboard", "Files", "Media", "Timer", "Search", "Settings"])
    assert(names(tree, "button").includes(name), `Native accessible button name: ${name}`);
  await record("native-expanded-ax-tree", { nodes: tree.length, names: names(tree, "button") });
  await invoke("island_keyboard_focus", { target: "tab" });
  await wait(
    () =>
      page
        .getByRole("button", { name: "Nab", exact: true })
        .evaluate((el) => el === globalThis.document.activeElement),
    "keyboard target",
  );
  const pins = await invoke("list_island_pins");
  assert(!pins.some((pin) => pin.slot === 9), "Slot 9 must be unassigned; no real pin is opened");
  await page.keyboard.press("Alt+9");
  await page.getByRole("alert").waitFor();
  const feedback = await wait(async () => {
    const state = await snapshot();
    const box = await page.locator(".island-morph").boundingBox();
    return box.width === 400 && state.input[0]?.hitrect.w === 416 && { state, box };
  }, "error inside native hit rectangle");
  const alert = await page.getByRole("alert").boundingBox();
  assert(
    alert.x >= feedback.box.x &&
      alert.y >= feedback.box.y &&
      alert.x + alert.width <= feedback.box.x + feedback.box.width &&
      alert.y + alert.height <= feedback.box.y + feedback.box.height,
  );
  tree = await ax();
  assert(names(tree, "button").includes("Dismiss"));
  assert(tree.some((node) => node.role?.value === "alert"));
  await page.keyboard.press("Tab");
  await wait(
    () =>
      page
        .getByRole("button", { name: "Dismiss", exact: true })
        .evaluate((el) => el === globalThis.document.activeElement),
    "dismiss keyboard focus",
  );
  await capture("error-focus");
  await record("native-error-feedback", { hitrectWidth: 416, pillWidth: 400 });
  await page.keyboard.press("Enter");
  await page.getByRole("navigation", { name: "Island modules" }).waitFor();
  await wait(
    async () => (await snapshot()).input[0].hitrect.w === 696,
    "restored expanded hit rectangle",
  );
  await record("native-error-dismiss-restores-surface");
  const note = await invoke("capture_note", {
    request: {
      requestId: randomUUID(),
      expectedScope: null,
      draft: {
        kind: "task",
        title: "Owned accessibility checklist",
        body: "Keyboard fixture",
        priority: "now",
        labels: ["a11y"],
      },
      patch: {
        items: [
          { id: "owned-a", text: "Read native button names", checked: false },
          { id: "owned-b", text: "Verify keyboard focus", checked: true },
        ],
      },
      reminders: [],
    },
  });
  assert.equal(note.scope, null);
  await page.keyboard.press("Control+2");
  await page.getByRole("textbox", { name: "Note title", exact: true }).waitFor();
  await page.getByRole("button", { name: "Owned accessibility checklist", exact: true }).waitFor();
  tree = await ax();
  assert(names(tree, "heading").includes("Notes"));
  assert(names(tree, "heading").includes("Recent notes"));
  assert(names(tree, "button").includes("Owned accessibility checklist"));
  assert(names(tree, "textbox").includes("Note title"));
  assert(names(tree, "checkbox").includes("Read native button names"));
  await reach(page, page.getByRole("textbox", { name: "Note title", exact: true }));
  const ring = await page
    .getByRole("textbox", { name: "Note title", exact: true })
    .evaluate((el) => {
      const style = globalThis.getComputedStyle(el);
      return {
        visible: el.matches(":focus-visible"),
        width: parseFloat(style.outlineWidth),
        style: style.outlineStyle,
      };
    });
  assert(ring.visible && ring.width >= 2 && ring.style === "solid");
  await capture("notes-focus");
  await record("native-notes-ax-tree-and-keyboard", {
    ring,
    checkedRoles: ["main", "heading", "button", "textbox", "checkbox"],
  });
  const ownedFolder = resolve(dirname(cursorPath), `a11y-pin-${randomUUID()}`);
  await mkdir(ownedFolder);
  await writeFile(resolve(ownedFolder, "owned-a11y.txt"), "Owned accessibility fixture.\n", {
    flag: "wx",
  });
  const ownedPinId = await invoke("files_save_pin", {
    draft: {
      id: null,
      path: ownedFolder,
      label: "Owned accessibility folder",
      slot: 1,
      alwaysMove: false,
    },
  });
  await page.keyboard.press("Control+4");
  const pin = page.getByRole("button", { name: /^Owned accessibility folder / });
  await reach(page, pin);
  await page.keyboard.press("Enter");
  const preview = page.getByRole("dialog", {
    name: "Owned accessibility folder recent items",
    exact: true,
  });
  const close = preview.getByRole("button", { name: "Close", exact: true });
  await wait(
    () => close.evaluate((el) => el === globalThis.document.activeElement),
    "pin preview keyboard entry",
  );
  await preview.getByRole("button", { name: /^owned-a11y.txt/ }).waitFor();
  tree = await ax();
  assert(names(tree, "dialog").includes("Owned accessibility folder recent items"));
  await reach(page, preview.getByRole("button", { name: "Copy path", exact: true }));
  await capture("pin-preview-focus");
  await page.keyboard.press("Tab");
  await preview.waitFor({ state: "detached" });
  await reach(page, pin);
  await page.keyboard.press("Enter");
  await wait(
    () => close.evaluate((el) => el === globalThis.document.activeElement),
    "pin preview keyboard re-entry",
  );
  await page.keyboard.press("Escape");
  await preview.waitFor({ state: "detached" });
  assert(await pin.evaluate((el) => el === globalThis.document.activeElement));
  await record("native-pin-preview-keyboard", {
    ownedPinId,
    dialogNamed: true,
    tabDismissed: true,
    focusReturned: true,
    noPinActionInvoked: true,
  });
  await page.keyboard.press("Control+1");
  await page.getByRole("heading", { name: "Nab", exact: true }).waitFor();
  await record("native-keyboard-return");
  await page.keyboard.press("Control+2");
  await page.getByRole("button", { name: "Owned accessibility checklist", exact: true }).waitFor();
  await record("native-notes-ready-for-passive-uia");
  assert.deepEqual(errors, []);
  await writeFile(
    resolve(folder, `${prefix}-native-accessibility.json`),
    JSON.stringify(
      {
        passed: true,
        scope:
          "Actual release WebView2 and native hit rectangles with owned app-data and acceptance-only cursor/focus providers",
        entryFile: entry.file,
        entrySha256: hash(new Uint8Array(entry.bytes)),
        checks,
        captures,
        errors,
        noRealCursorOrForegroundChange: true,
        noDownloadOrFileAction: true,
      },
      null,
      2,
    ) + "\n",
    { flag: "wx" },
  );
  globalThis.console.log(
    `Passed ${checks.length} actual WebView2 accessibility and keyboard checks.`,
  );
} catch (error) {
  if (page && !page.isClosed()) {
    const bytes = await page.screenshot({ scale: "device", animations: "disabled", caret: "hide" });
    await writeFile(resolve(folder, `${prefix}-native-accessibility-failed.png`), bytes, {
      flag: "wx",
    });
  }
  await writeFile(
    resolve(folder, `${prefix}-native-accessibility-failure.json`),
    JSON.stringify({ passed: false, message: String(error), checks, captures, errors }, null, 2) +
      "\n",
    { flag: "wx" },
  );
  throw error;
} finally {
  await browser.close();
}
