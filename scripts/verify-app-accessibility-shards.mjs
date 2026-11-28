import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { createHash } from "node:crypto";
import { open, readFile, readdir, writeFile } from "node:fs/promises";
import process from "node:process";
import { fileURLToPath, URL } from "node:url";
import { scenarios } from "./accessibility/scenarios.mjs";

// Every child owns its browser and preview; shared build/audit inputs are read-only.
// Each selected state still runs all eight appearance/motion combinations.
const prefix = process.argv[2];
assert(/^v72-[a-z0-9-]+$/.test(prefix), "Use a fresh V7.2 evidence prefix");
const root = fileURLToPath(new URL("../", import.meta.url));
const folder = new URL("../progress/v2/M12/", import.meta.url);
assert(!(await readdir(folder)).some((name) => name.startsWith(`${prefix}-`)));
const names = scenarios.map((scenario) => scenario.name);
assert.equal(new Set(names).size, names.length);
assert(names.every((name) => /^[a-z0-9-]+$/.test(name)));
const sha = (bytes) => createHash("sha256").update(bytes).digest("hex");
const source = await readFile(fileURLToPath(import.meta.url));
const groups = Array.from({ length: 4 }, (_, index) =>
  names.filter((_, position) => position % 4 === index),
);
const results = await Promise.all(
  groups.map(async (selected, index) => {
    assert(selected.length);
    const childPrefix = `${prefix}-part-${index + 1}`;
    const log = `.tools/${childPrefix}.log`;
    const output = await open(new URL(`../${log}`, import.meta.url), "wx");
    let exitCode;
    try {
      const child = spawn(process.execPath, ["scripts/verify-app-accessibility.mjs", childPrefix], {
        cwd: root,
        windowsHide: true,
        stdio: ["ignore", output.fd, output.fd],
        env: {
          ...process.env,
          NABBIT_A11Y_PROBE: "0",
          NABBIT_A11Y_COMPONENTS: "0",
          NABBIT_A11Y_FILTER: `^(?:${selected.join("|")})$`,
        },
      });
      exitCode = await new Promise((resolve, reject) => {
        child.once("error", reject);
        child.once("exit", (code, signal) => resolve(signal ? -1 : code));
      });
    } finally {
      await output.close();
    }
    const reportFile = `${childPrefix}-accessibility.json`;
    const reportBytes = await readFile(new URL(reportFile, folder));
    const report = JSON.parse(reportBytes);
    assert.equal(report.definedScenarios, names.length);
    assert.equal(report.selectedScenarios, selected.length);
    assert.deepEqual(
      [...new Set(report.results.map((row) => row.name))].sort(),
      [...selected].sort(),
    );
    globalThis.console.log(`${childPrefix}: exit ${exitCode}, ${report.results.length} checks`);
    return {
      prefix: childPrefix,
      scenarios: selected,
      exitCode,
      passed: exitCode === 0 && report.passed,
      report: reportFile,
      reportSha256: sha(reportBytes),
      log,
    };
  }),
);
assert.equal(sha(await readFile(fileURLToPath(import.meta.url))), sha(source));
await writeFile(
  new URL(`${prefix}-shards.json`, folder),
  JSON.stringify(
    {
      taskComplete: false,
      scope: "Disjoint registry partitions; all eight combinations per app state",
      orchestratorSha256: sha(source),
      definedScenarios: names,
      results,
      passed: results.every((result) => result.passed),
    },
    null,
    2,
  ) + "\n",
  { flag: "wx" },
);
if (results.some((result) => !result.passed)) process.exitCode = 1;
