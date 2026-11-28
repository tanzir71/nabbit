import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { mkdir, readFile, readdir, writeFile } from "node:fs/promises";
import { fileURLToPath, pathToFileURL, URL } from "node:url";
import { relative } from "node:path";
import process from "node:process";
import { chromium } from "playwright";
import { preview } from "vite";
import { installMockIpc } from "./screenshots/mock-ipc.mjs";
import { fixtureData, captureTime } from "./screenshots/fixtures.mjs";
import { deterministicRenderingFlags } from "./screenshots/policy.mjs";
import { scenarios } from "./accessibility/scenarios.mjs";
import { walk } from "./accessibility/keyboard.mjs";
import { inspectMotion } from "./accessibility/motion.mjs";
import { reviewContrast } from "./accessibility/contrast.mjs";

const root = fileURLToPath(new URL("../", import.meta.url));
const sha = (bytes) => createHash("sha256").update(bytes).digest("hex");
const sourcePins = new Map();
async function pinModule(url) {
  if (sourcePins.has(url.href)) return;
  const source = await readFile(url);
  sourcePins.set(url.href, {
    file: relative(root, fileURLToPath(url)).replaceAll("\\", "/"),
    sha256: sha(source),
    bytes: source.length,
  });
  for (const match of source
    .toString("utf8")
    .matchAll(/\bfrom\s*["'](\.[^"']+\.mjs)["']|\bimport\s*["'](\.[^"']+\.mjs)["']/g))
    await pinModule(new URL(match[1] ?? match[2], url));
}
await pinModule(pathToFileURL(fileURLToPath(import.meta.url)));
const buildManifest = await readFile(
  new URL("../dist/.vite/manifest.json", import.meta.url),
  "utf8",
);
const buildManifestSha256 = sha(buildManifest);
const assetFiles = [
  ...new Set(
    Object.values(JSON.parse(buildManifest)).flatMap((entry) => [
      entry.file,
      ...(entry.css ?? []),
      ...(entry.assets ?? []),
    ]),
  ),
];
const buildAssets = await Promise.all(
  assetFiles.map(async (file) => {
    assert(file && !file.startsWith("/") && !file.split("/").includes(".."));
    const bytes = await readFile(new URL(`../dist/${file}`, import.meta.url));
    return { file, sha256: sha(bytes), bytes: bytes.length };
  }),
);
const prefix = process.argv[2];
assert(/^v72-[a-z0-9-]+$/.test(prefix), "Use a fresh V7.2 evidence prefix");
const folder = new URL("../progress/v2/M12/", import.meta.url);
await mkdir(folder, { recursive: true });
assert(
  !(await readdir(folder)).some((name) => name.startsWith(`${prefix}-`)),
  "Evidence prefixes cannot be reused",
);
assert.equal(
  new Set(scenarios.map((scenario) => scenario.name)).size,
  scenarios.length,
  "Scenario names must be unique",
);
const axe = await readFile(new URL("../node_modules/axe-core/axe.min.js", import.meta.url), "utf8");
const available = [
  ...scenarios,
  ...(process.env.NABBIT_A11Y_COMPONENTS === "1"
    ? [
        {
          name: "components-preview",
          group: "foundations",
          entry: "components.html",
          surface: "components",
          label: "components",
          viewport: { width: 1420, height: 1000 },
          async prepare(page) {
            await page.getByRole("heading", { name: "Nabbit components", exact: true }).waitFor();
          },
        },
      ]
    : []),
];
const selected = available.filter(
  (scenario) =>
    !process.env.NABBIT_A11Y_FILTER ||
    new RegExp(process.env.NABBIT_A11Y_FILTER).test(scenario.name),
);
assert(selected.length);
const probe = process.env.NABBIT_A11Y_PROBE === "1";
const probeTheme = process.env.NABBIT_A11Y_THEME ?? "light";
assert(["light", "dark"].includes(probeTheme));
const matrix = probe
  ? [{ theme: probeTheme, scale: 1, motion: "reduce" }]
  : ["light", "dark"].flatMap((theme) =>
      [1, 1.5].flatMap((scale) =>
        ["no-preference", "reduce"].map((motion) => ({ theme, scale, motion })),
      ),
    );
const results = [];
let server, browser, browserVersion;
let integrity;
try {
  server = await preview({
    root,
    preview: { host: "127.0.0.1", port: 0, strictPort: true, open: false },
    logLevel: "error",
  });
  const base = `http://127.0.0.1:${server.httpServer.address().port}`;
  browser = await chromium.launch({ headless: true, args: [...deterministicRenderingFlags] });
  browserVersion = browser.version();
  for (const config of matrix)
    for (const scenario of selected) {
      const context = await browser.newContext({
        viewport: scenario.viewport,
        colorScheme: config.theme,
        deviceScaleFactor: config.scale,
        reducedMotion: config.motion,
        serviceWorkers: "block",
        acceptDownloads: false,
        locale: "en-US",
        timezoneId: "UTC",
      });
      const issues = [],
        row = { name: scenario.name, group: scenario.group, ...config, issues };
      let page;
      try {
        await context.route("**/*", (route) => {
          const request = route.request();
          if (new URL(request.url()).origin !== base || request.method() !== "GET") {
            issues.push({
              kind: "unexpected-network",
              method: request.method(),
              url: request.url(),
            });
            return route.abort();
          }
          return route.continue();
        });
        await context.routeWebSocket(/.*/, (socket) => {
          issues.push({ kind: "unexpected-websocket", url: socket.url() });
          socket.close();
        });
        const fixture = scenario.fixture?.(config.theme, config.scale) ?? {
          data: fixtureData(scenario.name),
        };
        row.fixtureSha256 = sha(JSON.stringify(fixture));
        if (fixture.responses?.get_island_surface)
          fixture.responses.get_island_surface.reducedMotion = config.motion === "reduce";
        await context.addInitScript(installMockIpc, {
          theme: config.theme,
          label: scenario.label,
          ...fixture,
        });
        page = await context.newPage();
        context.on("page", (popup) => {
          issues.push({ kind: "unexpected-popup", url: popup.url() });
          void popup.close();
        });
        page.on("download", () => issues.push({ kind: "unexpected-browser-download" }));
        page.on("dialog", (dialog) => {
          issues.push({ kind: "unexpected-browser-dialog", message: dialog.message() });
          void dialog.dismiss();
        });
        page.setDefaultTimeout(10000);
        page.on("pageerror", (error) => issues.push({ kind: "runtime", message: error.message }));
        page.on("console", (message) => {
          if (message.type() === "error") issues.push({ kind: "console", message: message.text() });
        });
        await page.clock.setFixedTime(new Date(captureTime));
        await page.goto(`${base}/${scenario.entry}${scenario.query ?? ""}`, {
          waitUntil: "networkidle",
        });
        await scenario.prepare(page);
        // Await only fixture-opening morphs. Subsequent Tab/arrow focus samples
        // remain immediate, including opacity and occlusion checks.
        row.setupMorphs = await page.evaluate(async () => {
          const settled = [];
          for (let round = 0; round < 8; round++) {
            const animations = (
              globalThis.document.querySelector(".island-morph")?.getAnimations() ?? []
            ).filter((animation) => animation.playState === "running");
            if (!animations.length) return settled;
            for (const animation of animations) {
              const timing = animation.effect.getComputedTiming();
              if (!Number.isFinite(timing.endTime) || timing.endTime > 5000)
                throw new Error("Unexpected unbounded island opening animation");
              settled.push({
                property: animation.transitionProperty ?? animation.animationName,
                endTime: timing.endTime,
              });
            }
            await Promise.all(animations.map((animation) => animation.finished.catch(() => {})));
          }
          throw new Error("Island opening animation did not settle");
        });
        row.appearance = await page.evaluate(() => ({
          theme: globalThis.document.documentElement.dataset.theme,
          islandTheme: globalThis.document.querySelector(".island-host")?.dataset.theme ?? null,
          scale: globalThis.devicePixelRatio,
          viewport: { width: globalThis.innerWidth, height: globalThis.innerHeight },
        }));
        assert.equal(row.appearance.scale, config.scale);
        await page.evaluate(async () => {
          await globalThis.document.fonts.ready;
          await Promise.all([...globalThis.document.images].map((img) => img.decode()));
        });
        await page.addScriptTag({ content: axe });
        row.axe = await page.evaluate(async () => {
          const result = await globalThis.axe.run(globalThis.document, {
            resultTypes: ["violations", "incomplete"],
          });
          // Preserve every violation/incomplete check, while successful rule
          // records need their IDs and counts rather than repeated node HTML.
          return {
            ...result,
            passes: result.passes.map(({ id, impact, nodes }) => ({
              id,
              impact,
              nodeCount: nodes.length,
            })),
            inapplicable: result.inapplicable.map(({ id }) => ({ id })),
          };
        });
        row.axe.contrastReviews = await page.evaluate(reviewContrast, row.axe.incomplete);
        for (const item of row.axe.violations)
          issues.push({
            kind: "axe",
            id: item.id,
            impact: item.impact,
            targets: item.nodes.map((node) => node.target),
          });
        row.setupCallCount = await page.evaluate(
          () => globalThis.__NABBIT_CAPTURE__.snapshot().calls.length,
        );
        row.keyboard = scenario.keyboardWalk ? await scenario.keyboardWalk(page) : await walk(page);
        issues.push(...row.keyboard.problems);
        row.motionAudit = await page.evaluate(inspectMotion);
        assert.equal(row.motionAudit.preference, config.motion === "reduce");
        if (config.motion === "reduce") issues.push(...row.motionAudit.issues);
        await scenario.validate?.(page);
        row.iconLabels = await page.evaluate(() =>
          [...globalThis.document.querySelectorAll('button:not([role="switch"]),[role="button"]')]
            .filter(
              (el) =>
                !el.closest("[inert]") &&
                el.getClientRects().length &&
                (!el.checkVisibility || el.checkVisibility()),
            )
            .filter((el) => !el.innerText?.trim() || /^[\s·…×+−✕☰⚙›‹<>↗⟳]+$/.test(el.innerText))
            .map((el) => ({
              html: el.outerHTML.slice(0, 700),
              ariaLabel: el.getAttribute("aria-label"),
              title: el.getAttribute("title"),
            })),
        );
        for (const icon of row.iconLabels)
          if (!icon.ariaLabel?.trim()) issues.push({ kind: "missing-icon-aria-label", icon });
        row.ipc = await page.evaluate(() => globalThis.__NABBIT_CAPTURE__.snapshot());
        const unintended = row.ipc.calls.filter(({ command }) =>
          /^(start_download|resume_download|retry_download|cancel_download|pause_download|copy_clipboard_entry|clipboard_transform|clipboard_context_action|tool_start|tool_submit|files_execute|files_undo|clear_clipboard_history|delete_clipboard_entry)$/.test(
            command,
          ),
        );
        if (unintended.length)
          issues.push({ kind: "unexpected-job-or-clipboard-write", calls: unintended });
        if (row.ipc.unsupported.length)
          issues.push({ kind: "unsupported-ipc", commands: row.ipc.unsupported });
      } catch (error) {
        issues.push({ kind: "scenario", message: String(error) });
      } finally {
        if (page) {
          const file = `${prefix}-${scenario.name}-${config.theme}@${config.scale}x-${config.motion === "reduce" ? "reduced" : "motion"}${issues.length ? "-failed" : ""}.png`;
          const png = await page.screenshot({
            scale: "device",
            caret: "hide",
            animations: "disabled",
            omitBackground: scenario.surface === "island",
          });
          await writeFile(new URL(file, folder), png, { flag: "wx" });
          row.capture = {
            file,
            sha256: sha(png),
            bytes: png.length,
            focusPreserved: true,
            stillAnimationPolicy: "disabled only for screenshot readback",
          };
          if (png.length > 300000) issues.push({ kind: "png-budget", bytes: png.length });
          const repeat = await page.screenshot({
            scale: "device",
            caret: "hide",
            animations: "disabled",
            omitBackground: scenario.surface === "island",
          });
          row.capture.repeatSha256 = sha(repeat);
          if (sha(repeat) !== row.capture.sha256) {
            const repeatFile = file.replace(/\.png$/, "-repeat.png");
            await writeFile(new URL(repeatFile, folder), repeat, { flag: "wx" });
            row.capture.repeatFile = repeatFile;
            issues.push({ kind: "png-repeat-mismatch" });
          }
          if (!issues.length && scenario.afterCapture) {
            try {
              row.journey = await scenario.afterCapture(page);
              row.ipcAfterJourney = await page.evaluate(() =>
                globalThis.__NABBIT_CAPTURE__.snapshot(),
              );
              assert.deepEqual(row.ipcAfterJourney.unsupported, []);
            } catch (error) {
              issues.push({ kind: "keyboard-journey", message: String(error) });
            }
          }
        }
        for (const snapshot of [row.ipc, row.ipcAfterJourney]) {
          if (!snapshot?.state) continue;
          snapshot.stateSummary = {
            sha256: sha(JSON.stringify(snapshot.state)),
            keys: Object.keys(snapshot.state),
            collections: Object.fromEntries(
              Object.entries(snapshot.state)
                .filter(([, value]) => Array.isArray(value))
                .map(([key, value]) => [key, value.length]),
            ),
          };
          delete snapshot.state;
        }
        results.push(row);
        await context.close();
      }
      globalThis.console.log(
        `${scenario.name}/${config.theme}/${config.scale}/${config.motion}: ${issues.length ? issues.map((issue) => issue.kind).join(",") : "pass"}`,
      );
    }
} finally {
  await browser?.close();
  if (server)
    await new Promise((done, reject) =>
      server.httpServer.close((error) => (error ? reject(error) : done())),
    );
  integrity = {
    buildUnchanged:
      buildManifestSha256 ===
      sha(await readFile(new URL("../dist/.vite/manifest.json", import.meta.url))),
    sourcesUnchanged: (
      await Promise.all(
        [...sourcePins].map(async ([url, pin]) => sha(await readFile(new URL(url))) === pin.sha256),
      )
    ).every(Boolean),
    assetsUnchanged: (
      await Promise.all(
        buildAssets.map(
          async (pin) =>
            sha(await readFile(new URL(`../dist/${pin.file}`, import.meta.url))) === pin.sha256,
        ),
      )
    ).every(Boolean),
  };
  await writeFile(
    new URL(`${prefix}-accessibility.json`, folder),
    JSON.stringify(
      {
        prefix,
        taskComplete: false,
        coveragePending: ["Native release acceptance and final aggregate task receipt"],
        fullMatrix: !probe && !process.env.NABBIT_A11Y_FILTER,
        definedScenarios: available.length,
        selectedScenarios: selected.length,
        buildManifestSha256,
        buildSnapshot: { manifestText: buildManifest, assets: buildAssets },
        runtime: { node: process.version, chromium: browserVersion, platform: process.platform },
        sourcePins: [...sourcePins.values()],
        integrity,
        results,
        passed:
          results.length === selected.length * matrix.length &&
          results.every((row) => !row.issues.length) &&
          integrity.buildUnchanged &&
          integrity.sourcesUnchanged &&
          integrity.assetsUnchanged,
      },
      null,
      2,
    ) + "\n",
    { flag: "wx" },
  );
}
if (
  results.some((row) => row.issues.length) ||
  !integrity?.buildUnchanged ||
  !integrity?.sourcesUnchanged ||
  !integrity?.assetsUnchanged
)
  process.exitCode = 1;
