import assert from "node:assert/strict";
import { readFile, writeFile } from "node:fs/promises";
import { fileURLToPath, URL } from "node:url";
import process from "node:process";
import { captureSuite } from "./screenshots/harness.mjs";
import { fixtureData } from "./screenshots/fixtures.mjs";
import { mediaFixture } from "./screenshots/media-fixtures.mjs";

const root = fileURLToPath(new URL("../", import.meta.url));
const prefix = process.argv[2];
assert(/^v71-[a-z0-9-]+$/.test(prefix), "Supply a fresh evidence prefix");
const axe = await readFile(new URL("../node_modules/axe-core/axe.min.js", import.meta.url), "utf8");
const title = "Owned long title — বাংলা العربية ✨ " + "Full original title ".repeat(160);
const artist = "Owned long artist · " + "Original artist ".repeat(45);
const modes = [
  "unsupported-hover",
  "unsupported-drop",
  "wrong-zone",
  "download-compact",
  "download-peek",
  "timer-compact",
  "media-peek",
  "media-expanded",
  "tool-peek",
];
function baseFixture(state, event = null) {
  const data = fixtureData("island-idle");
  const snapshot = {
    revision: 1,
    preferences: {
      order: [
        "privacy",
        "timerEnding",
        "download",
        "tool",
        "link",
        "result",
        "media",
        "timer",
        "power",
      ],
      disabled: [],
      showAlertsOverFullscreen: false,
      focusMode: false,
      hiddenUntilMs: null,
    },
    syncState: "localOnly",
    views: [
      {
        label: "island",
        gate: "visible",
        fullscreen: false,
        userHidden: false,
        focusMode: false,
        primary: event
          ? {
              id: "owned-long-title",
              category:
                event.kind === "timerTick"
                  ? "timer"
                  : event.kind === "toolResult"
                    ? "result"
                    : "download",
              event,
              alert: false,
              bubbleOnly: false,
            }
          : null,
        bubble: null,
        queue: [],
      },
    ],
  };
  return {
    data,
    responses: {
      get_activity_snapshot: snapshot,
      get_island_surface: {
        label: "island",
        generation: 1,
        state,
        owner: state === "idle" ? "native" : "webview",
        shape: "island",
        reducedMotion: true,
        width: event?.kind === "timerTick" ? 240 : event ? 320 : 112,
        height: event ? 32 : 26,
        snapshot,
      },
    },
  };
}
const cases = modes.map((mode) => ({
  name: `island-edge-${mode}`,
  suite: "surfaces",
  entry: "island.html",
  surface: "island",
  label: "island",
  viewport: { width: 720, height: 460 },
  transparent: true,
  retainFailures: true,
  media: mode.startsWith("media"),
  font: mode.startsWith("unsupported") || mode === "wrong-zone" ? "h2" : undefined,
  figmaNode: mode.endsWith("compact") ? "7:103" : mode.includes("media") ? "10:341" : "8:119",
  fixture() {
    if (mode.startsWith("media")) {
      const seed = mediaFixture(mode === "media-peek" ? "peek" : "expanded");
      const session = seed.data.media.sessions.find((s) => s.id === seed.data.media.selected);
      session.title = title;
      session.artist = artist;
      Object.assign(seed.responses.get_activity_snapshot.views[0].primary.event, { title, artist });
      return seed;
    }
    if (mode.startsWith("download"))
      return baseFixture(mode.endsWith("compact") ? "live" : "peek", {
        kind: "downloadProgress",
        jobId: "owned-long",
        title,
        percent: 62,
        speed: null,
        eta: null,
      });
    if (mode === "timer-compact")
      return baseFixture("live", {
        kind: "timerTick",
        id: "owned-long-timer",
        remainingS: 900,
        label: title,
      });
    if (mode === "tool-peek")
      return baseFixture("peek", {
        kind: "toolResult",
        jobId: "owned-long-tool",
        path: `D:\\Owned\\${title}.mp4`,
        beforeBytes: 4000000,
        afterBytes: 2000000,
        note: null,
      });
    return baseFixture("idle");
  },
  async ready(page) {
    try {
      const content = page.locator(".island-morph > .island-content");
      await page.waitForFunction(
        () => !globalThis.document.querySelector(".island-morph").dataset.bootstrapping,
      );
      let assertions;
      if (mode.startsWith("unsupported") || mode === "wrong-zone") {
        await page.evaluate((wrongZone) => {
          const data = new globalThis.DataTransfer();
          data.setData(
            wrongZone ? "text/plain" : "application/x-nabbit-owned-fixture",
            "Owned drag",
          );
          globalThis.document
            .querySelector(".island-host")
            .dispatchEvent(
              new globalThis.DragEvent("dragenter", { bubbles: true, dataTransfer: data }),
            );
        }, mode === "wrong-zone");
        await page.waitForFunction(
          () => globalThis.document.querySelector(".island-host").dataset.islandState === "drop",
        );
        if (mode !== "unsupported-hover") {
          await page.evaluate((wrongZone) => {
            const data = new globalThis.DataTransfer();
            data.setData(
              wrongZone ? "text/plain" : "application/x-nabbit-owned-fixture",
              "Owned drag",
            );
            const target = globalThis.document.querySelector(
              wrongZone ? '[data-drop-zone="shelf"]' : ".island-host",
            );
            target.dispatchEvent(
              new globalThis.DragEvent("drop", {
                bubbles: true,
                cancelable: true,
                dataTransfer: data,
              }),
            );
          }, mode === "wrong-zone");
          await content.getByRole("button", { name: "Dismiss", exact: true }).waitFor();
          await page.keyboard.press("Tab");
          assert.equal(await page.locator(":focus").textContent(), "Dismiss");
        }
        assert(await content.getByRole("alert").isVisible());
        assert((await content.getByRole("alert").textContent()).includes("Can't use this here"));
        const pill = await page.locator(".island-morph").boundingBox();
        const alert = await content.getByRole("alert").boundingBox();
        assert(
          alert.x >= pill.x &&
            alert.y >= pill.y &&
            alert.x + alert.width <= pill.x + pill.width &&
            alert.y + alert.height <= pill.y + pill.height,
          "Feedback must fit inside the native hit surface",
        );
        const calls = await page.evaluate(() => globalThis.__NABBIT_CAPTURE__.snapshot().calls);
        assert(
          !calls.some(({ command }) =>
            /^(start_download|island_review_url|island_stage_drop|files_execute|tool_submit)/.test(
              command,
            ),
          ),
        );
        assertions = {
          visibleFeedback: true,
          withinPill: true,
          forbiddenWorkCalls: 0,
          keyboardDismissFocused: mode !== "unsupported-hover",
        };
      } else {
        if (mode === "media-expanded")
          await page.getByRole("button", { name: "Media", exact: true }).click();
        const text = content.locator(".island-ellipsis").first();
        await text.waitFor();
        const expected = mode === "tool-peek" ? `D:\\Owned\\${title}.mp4` : title;
        assert.equal(await text.getAttribute("title"), expected);
        const geometry = await text.evaluate((element) => ({
          scrollWidth: element.scrollWidth,
          clientWidth: element.clientWidth,
          overflow: globalThis.getComputedStyle(element).textOverflow,
          whiteSpace: globalThis.getComputedStyle(element).whiteSpace,
        }));
        assert(geometry.scrollWidth > geometry.clientWidth, "Fixture must actually overflow");
        assert.equal(geometry.overflow, "ellipsis");
        assert.equal(geometry.whiteSpace, "nowrap");
        const cdp = await page.context().newCDPSession(page);
        let fonts;
        try {
          await cdp.send("DOM.enable");
          await cdp.send("CSS.enable");
          const { root } = await cdp.send("DOM.getDocument");
          const { nodeId } = await cdp.send("DOM.querySelector", {
            nodeId: root.nodeId,
            selector: ".island-morph > .island-content .island-ellipsis",
          });
          ({ fonts } = await cdp.send("CSS.getPlatformFontsForNode", { nodeId }));
          assert(
            fonts.some(
              (font) => font.familyName === "Geist" && font.isCustomFont && font.glyphCount > 0,
            ),
            "Latin title glyphs must use bundled Geist; the Latin subset uses system fonts for Bengali, Arabic and emoji",
          );
        } finally {
          await cdp.detach();
        }
        if (mode.startsWith("media"))
          assert.equal(
            await content.locator(".media-titles > span").getAttribute("title"),
            `${artist} · ${await content.locator(".media-titles > span").evaluate((el) => el.textContent.split(" · ").at(-1))}`,
          );
        assertions = {
          fullTitleCharacters: expected.length,
          exactTitleAttribute: true,
          geometry,
          fonts,
        };
      }
      await page.addScriptTag({ content: axe });
      const accessibility = await page.evaluate(() =>
        globalThis.axe.run(globalThis.document, { resultTypes: ["violations", "incomplete"] }),
      );
      assert.equal(
        accessibility.violations.length,
        0,
        JSON.stringify(accessibility.violations.map((v) => ({ id: v.id, impact: v.impact }))),
      );
      return {
        ...assertions,
        accessibility,
        scope:
          "Production preview and owned DOM input with mocked IPC; native OLE, full common-control text and drop ownership are verified separately.",
      };
    } catch (error) {
      const metadata = await page.evaluate(() => ({
        theme: globalThis.matchMedia("(prefers-color-scheme: dark)").matches ? "dark" : "light",
        scale: globalThis.devicePixelRatio,
      }));
      const bytes = await page.screenshot({ scale: "device", omitBackground: true });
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
assert.equal(report.captures.length, modes.length * 4);
globalThis.console.log(
  `Verified ${report.captures.length} exact-repeat island feedback/title views with default axe scans.`,
);
