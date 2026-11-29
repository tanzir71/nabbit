import assert from "node:assert/strict";
import { access, readFile, stat, writeFile } from "node:fs/promises";
import { createHash } from "node:crypto";
import { parseArgs } from "node:util";
import { resolve, sep } from "node:path";
import { fileURLToPath, URL } from "node:url";
import { JSDOM } from "jsdom";

const root = fileURLToPath(new URL("../", import.meta.url));
const { values } = parseArgs({ options: { report: { type: "string" } } });
const docs = resolve(root, "docs");
const base = new URL("https://tanzir71.github.io/nabbit/");
const pages = ["index.html", "404.html"];
const documents = new Map();
const resources = new Set([...pages, "llms.txt"]);
for (const path of [...resources, ".nojekyll"]) await access(resolve(docs, path));
for (const path of pages)
  documents.set(path, new JSDOM(await readFile(resolve(docs, path), "utf8")).window.document);

function localPath(url) {
  assert.equal(url.origin, base.origin, `Unexpected resource origin: ${url.href}`);
  assert(url.pathname.startsWith(base.pathname), `URL escapes /nabbit/: ${url.href}`);
  let path = decodeURIComponent(url.pathname.slice(base.pathname.length));
  if (!path || path.endsWith("/")) path += "index.html";
  assert(resolve(docs, path).startsWith(`${docs}${sep}`), `Path escapes docs: ${path}`);
  return path;
}

async function checkCss(css, path) {
  assert(!/@import\b/i.test(css), "CSS imports must be bundled locally");
  for (const match of css.matchAll(/url\(\s*["']?([^"')\s]+)["']?\s*\)/g))
    await checkResource(match[1], path);
}

async function checkResource(value, page) {
  assert(!/^(?:[a-z]+:|\/)/i.test(value), `Asset URL must be relative: ${value}`);
  const path = localPath(new URL(value, new URL(page, base)));
  const info = await stat(resolve(docs, path));
  assert(info.isFile() && info.size > 0, `Missing or empty asset: ${path}`);
  if (resources.has(path)) return;
  resources.add(path);
  if (path.endsWith(".css")) await checkCss(await readFile(resolve(docs, path), "utf8"), path);
}

for (const [path, document] of documents) {
  for (const anchor of document.querySelectorAll("a[href]")) {
    const url = new URL(anchor.getAttribute("href"), new URL(path, base));
    if (url.origin !== base.origin) continue;
    const targetPath = localPath(url);
    await access(resolve(docs, targetPath));
    if (url.hash)
      assert(
        documents.get(targetPath)?.getElementById(decodeURIComponent(url.hash.slice(1))),
        `Missing anchor: ${url.href}`,
      );
  }
  for (const resource of document.querySelectorAll(
    "[src], source[srcset], link[rel='stylesheet'], link[rel='icon'], link[rel='preload']",
  )) {
    await checkResource(
      resource.getAttribute("src") ??
        resource.getAttribute("srcset") ??
        resource.getAttribute("href"),
      path,
    );
  }
  for (const style of document.querySelectorAll("style")) await checkCss(style.textContent, path);
}

const landing = documents.get("index.html");
assert(
  !/\b(?:pinned|desktop) board\b|pin a board/i.test(landing.body.textContent),
  "Desktop board is v2.1, so v2 landing copy must describe available stickies",
);
assert.equal(landing.querySelector('link[rel="canonical"]')?.getAttribute("href"), base.href);
assert.equal(landing.querySelector('meta[property="og:url"]')?.getAttribute("content"), base.href);
assert(landing.querySelector('meta[property="og:title"]'));
assert.equal(landing.querySelector('footer a[href="llms.txt"]')?.textContent.trim(), "llms.txt");
assert(!landing.querySelector('a[href="demo/"]'), "The obsolete v0.1 demo was retired in V7.5");
await assert.rejects(access(resolve(docs, "demo/index.html")), { code: "ENOENT" });

const current = landing.querySelector('meta[name="nabbit-milestone"]')?.getAttribute("content");
assert(/^M(?:[0-9]|1[0-2])$/.test(current), "Invalid milestone metadata");
const currentIndex = Number(current.slice(1));
const milestones = [...landing.querySelectorAll("#progress [data-milestone]")];
assert.equal(milestones.length, 13, "Publish all milestones M0–M12");
const currentDone = milestones[currentIndex].dataset.status === "done";
for (const [index, row] of milestones.entries()) {
  assert.equal(row.dataset.milestone, `M${index}`, "Milestones must stay in order");
  const expected =
    index < currentIndex || (index === currentIndex && currentDone)
      ? "done"
      : index === currentIndex || (currentDone && index === currentIndex + 1)
        ? "in-progress"
        : "planned";
  assert.equal(row.dataset.status, expected, `Unexpected status for M${index}`);
  assert.equal(
    row.querySelector(".milestone-status")?.textContent.trim(),
    { done: "Done", "in-progress": "In progress", planned: "Planned" }[expected],
  );
  const screenshots = row.querySelector("a");
  if (expected === "done") {
    assert.equal(screenshots?.textContent.trim(), "Screenshots");
    assert.equal(
      screenshots?.getAttribute("href"),
      `https://github.com/tanzir71/nabbit/tree/main/progress/v2/M${index}`,
    );
  } else assert(!screenshots, `Unbuilt milestone M${index} must not advertise screenshots`);
}

const releaseUrl = "https://github.com/tanzir71/nabbit/releases/latest";
const release = JSON.parse(await readFile(resolve(docs, "assets/windows-release.json"), "utf8"));
assert.equal(release.version, "2.0.0");
assert.equal(release.tag, "2.0.0");
assert.equal(release.latestUrl, releaseUrl);
assert(Number.isInteger(release.releaseId) && release.releaseId > 0 && release.publishedAt);
assert.equal(release.unsigned, true);
assert.equal(release.installers.length, 4);
assert.deepEqual(
  new Set(release.installers.map((asset) => asset.architecture)),
  new Set(["x64", "ARM64"]),
);
for (const asset of release.installers) {
  assert(/^[a-f0-9]{64}$/.test(asset.sha256) && asset.bytes > 1000000);
  assert(asset.url.startsWith("https://github.com/tanzir71/nabbit/releases/download/2.0.0/"));
  assert(asset.name.includes("2.0.0") && /\.(?:exe|msi)$/.test(asset.name));
}
assert.equal(landing.querySelector('meta[name="nabbit-release"]')?.content, release.version);
const ctas = [...landing.querySelectorAll("[data-download-cta]")];
assert.equal(ctas.length, 3, "Nav, hero and final primary CTAs must share the release switch");
for (const cta of ctas) {
  assert.equal(cta.textContent.trim(), "Download for Windows");
  assert.equal(cta.getAttribute("href"), releaseUrl);
}
assert.equal(
  landing.querySelector(".eyebrow")?.textContent.trim(),
  "FOR WINDOWS 10 AND 11 · OPEN SOURCE",
);
assert.equal(
  landing.querySelector(".release-note")?.textContent.trim(),
  "v2.0.0 · x64 and ARM64 · Unsigned installers · No account, no telemetry",
);
assert(
  !landing.body.textContent.includes("Follow the build") &&
    !landing.body.textContent.includes("In development"),
);
assert(
  ![...landing.querySelectorAll("button")].some((button) =>
    /^download/i.test(button.textContent.trim()),
  ),
  "Tray illustration must not be a dead Download button",
);

const notFound = documents.get("404.html");
assert(
  notFound
    .querySelector('meta[name="robots"]')
    ?.getAttribute("content")
    .split(/\s*,\s*/)
    .includes("noindex"),
);
assert(
  notFound.querySelector(`a[href="${base.href}"]`),
  "404 recovery must work from nested missing URLs",
);

for (const path of ["docs/index.html", "docs/llms.txt", "README.md"]) {
  const content = await readFile(resolve(root, path), "utf8");
  assert(content.includes(base.href), `Missing Pages link in ${path}`);
  assert(!content.includes("nabbit-local.vercel.app"), `Stale landing URL in ${path}`);
}
let bytes = 0;
for (const path of resources)
  if (!/\.(?:woff2?|ttf|otf)$/i.test(path)) bytes += (await stat(resolve(docs, path))).size;
assert(bytes <= 500000, `Site transfer exceeds 500 KB excluding fonts: ${bytes}`);
if (values.report) {
  const files = await Promise.all(
    [...resources].sort().map(async (file) => {
      const data = await readFile(resolve(docs, file));
      return {
        file,
        bytes: data.length,
        font: /\.(?:woff2?|ttf|otf)$/i.test(file),
        sha256: createHash("sha256").update(data).digest("hex"),
      };
    }),
  );
  await writeFile(
    resolve(root, values.report),
    JSON.stringify(
      {
        basePath: base.pathname,
        milestone: current,
        budgetBytesExcludingFonts: 500000,
        transferBytesExcludingFonts: bytes,
        pages,
        files,
        socialImage:
          "Metadata-only OG PNG is validated separately; it is not loaded by a normal page visit",
      },
      null,
      2,
    ) + "\n",
    { flag: "wx" },
  );
}
globalThis.console.log(
  `Verified Pages base path, links/assets, 13 milestone states, 3 released download CTAs, retired demo and 404 (${bytes} bytes excluding fonts).`,
);
