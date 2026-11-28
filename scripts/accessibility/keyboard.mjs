import assert from "node:assert/strict";

export async function reach(page, target, { limit = 300, backwards: forcedDirection } = {}) {
  await target.waitFor({ state: "visible" });
  const seen = new Map();
  const menuItem = await target.evaluate((el) => el.getAttribute("role") === "menuitem");
  const radio = await target.evaluate((el) => el.matches('input[type="radio"]'));
  // Tab in Quick capture deliberately opens the editor (§8.6). Reverse
  // navigation reaches surrounding controls without invoking that shortcut.
  const backwards =
    forcedDirection ??
    (await page.evaluate(
      () =>
        Boolean(globalThis.document.querySelector("[data-note-capture]:enabled")) &&
        !globalThis.document.querySelector("dialog[open], [aria-modal='true'], details[open]"),
    ));
  for (let step = 0; step < limit; step++) {
    if (await target.evaluate((element) => element === globalThis.document.activeElement)) return;
    const inRadioGroup =
      radio &&
      (await target.evaluate((el) => {
        const active = globalThis.document.activeElement;
        return (
          active?.matches('input[type="radio"]') &&
          active.name === el.name &&
          active.form === el.form
        );
      }));
    await page.keyboard.press(
      menuItem || inRadioGroup ? "ArrowDown" : backwards ? "Shift+Tab" : "Tab",
    );
    const key = (await page.evaluate(inspectFocus)).active?.selector ?? "body";
    seen.set(key, (seen.get(key) ?? 0) + 1);
    if (seen.get(key) > 3) break;
  }
  throw new Error(`Keyboard cannot reach ${target}: ${[...seen.keys()].join(" | ")}`);
}

export async function activate(page, target, key = "Enter") {
  await reach(page, target);
  await page.keyboard.press(key);
}

export async function type(page, target, text) {
  await reach(page, target);
  await page.keyboard.press("Control+A");
  await page.keyboard.type(text);
}

// This function is read-only: focus is changed only by browser key delivery or
// the application's own handlers. Native modal inertness defines the scope.
export function inspectFocus() {
  const doc = globalThis.document;
  const shown = (el) => {
    const style = globalThis.getComputedStyle(el),
      box = el.getBoundingClientRect();
    return (
      (!el.checkVisibility || el.checkVisibility()) &&
      style.display !== "none" &&
      style.visibility !== "hidden" &&
      box.width > 0 &&
      box.height > 0
    );
  };
  const dialogs = [
    ...doc.querySelectorAll('dialog[open], [role="dialog"], [aria-modal="true"]'),
  ].filter(shown);
  const menus = [...doc.querySelectorAll('[role="menu"]')].filter(shown);
  const details = [...doc.querySelectorAll("details[open]")].filter(
    (el) => shown(el) && el.contains(doc.activeElement),
  );
  const scope = menus.at(-1) ?? dialogs.at(-1) ?? details.at(-1) ?? doc;
  const menu = scope.getAttribute?.("role") === "menu";
  const nonmodalDialog =
    scope.getAttribute?.("role") === "dialog" &&
    !scope.matches('dialog[open], [aria-modal="true"]');
  const eligible = [
    ...scope.querySelectorAll(
      'button,a[href],input:not([type="hidden"]),select,textarea,summary,[tabindex]',
    ),
  ]
    .filter(
      (el) =>
        (menu ? el.getAttribute("role") === "menuitem" : el.tabIndex >= 0) &&
        !el.matches(":disabled") &&
        !el.closest("[inert]") &&
        shown(el),
    )
    .filter((el, _, all) => {
      if (!el.matches('input[type="radio"]') || !el.name) return true;
      const group = all.filter(
        (other) =>
          other.matches('input[type="radio"]') && other.name === el.name && other.form === el.form,
      );
      return el === (group.find((radio) => radio.checked) ?? group[0]);
    });
  const selector = (el) => {
    if (!el) return null;
    if (el.id) return `#${globalThis.CSS.escape(el.id)}`;
    const parts = [];
    while (el && el !== doc.documentElement) {
      const tag = el.tagName.toLowerCase();
      const siblings = [...el.parentElement.children].filter(
        (sibling) => sibling.tagName === el.tagName,
      );
      parts.unshift(`${tag}:nth-of-type(${siblings.indexOf(el) + 1})`);
      el = el.parentElement;
    }
    return `html > ${parts.join(" > ")}`;
  };
  const describe = (el) => ({
    selector: selector(el),
    tag: el.tagName,
    role: el.getAttribute("role"),
    type: el.getAttribute("type"),
    label:
      el.getAttribute("aria-label") ||
      el.getAttribute("title") ||
      el.labels?.[0]?.textContent.trim() ||
      el.innerText?.trim() ||
      "",
    ariaHidden: Boolean(el.closest('[aria-hidden="true"]')),
  });
  const active = doc.activeElement;
  let indicator = null,
    thumbAudit = null;
  if (active && active !== doc.body && active !== doc.documentElement) {
    let parent = active;
    const candidates = new Set([active]);
    for (let level = 0; level < 3 && parent; level++, parent = parent.parentElement) {
      candidates.add(parent);
      for (const child of parent.children) candidates.add(child);
    }
    for (const candidate of candidates) {
      const style = globalThis.getComputedStyle(candidate),
        box = candidate.getBoundingClientRect();
      let opacity = 1;
      for (let el = candidate; el; el = el.parentElement)
        opacity *= Number(globalThis.getComputedStyle(el).opacity);
      if (
        parseFloat(style.outlineWidth) >= 2 &&
        style.clipPath !== "inset(50%)" &&
        style.clip.replaceAll(" ", "") !== "rect(0px,0px,0px,0px)" &&
        !["none", "hidden"].includes(style.outlineStyle) &&
        style.outlineColor !== "rgba(0, 0, 0, 0)" &&
        opacity > 0 &&
        shown(candidate)
      ) {
        indicator = {
          selector: selector(candidate),
          width: parseFloat(style.outlineWidth),
          color: style.outlineColor,
          style: style.outlineStyle,
          box: box.toJSON(),
          withinViewport:
            box.bottom > 0 &&
            box.right > 0 &&
            box.top < globalThis.innerHeight &&
            box.left < globalThis.innerWidth,
        };
        break;
      }
    }
  }
  // Chromium returns the input's style for getComputedStyle(range, thumb).
  // Read the applicable thumb declarations instead; keep the actual input's
  // keyboard state and rendered geometry. The focused trim-handle stills also
  // show this indicator, so a correctly outlined native thumb is not mistaken
  // for an unoutlined control box.
  if (!indicator && active?.matches('input[type="range"]:focus-visible') && shown(active)) {
    const declarations = new Map(),
      appliedRules = [];
    const visit = (rules) => {
      for (const rule of rules) {
        if (
          rule.type === globalThis.CSSRule.MEDIA_RULE &&
          !globalThis.matchMedia(rule.conditionText).matches
        )
          continue;
        if (
          rule.type === globalThis.CSSRule.SUPPORTS_RULE &&
          !globalThis.CSS.supports(rule.conditionText)
        )
          continue;
        if (rule.selectorText) {
          const matches = rule.selectorText.split(",").some((selector) => {
            const suffix = "::-webkit-slider-thumb";
            return (
              selector.trim().endsWith(suffix) &&
              active.matches(selector.trim().slice(0, -suffix.length))
            );
          });
          if (matches) {
            appliedRules.push(rule.cssText);
            for (const property of rule.style)
              declarations.set(property, rule.style.getPropertyValue(property));
            for (const property of ["outline-width", "outline-style", "outline-color", "outline"])
              if (rule.style.getPropertyValue(property))
                declarations.set(property, rule.style.getPropertyValue(property));
          }
        } else if (rule.cssRules) visit(rule.cssRules);
      }
    };
    for (const sheet of doc.styleSheets) visit(sheet.cssRules);
    // A shorthand containing var() has no serialized longhands in CSSOM.
    const outline = declarations
      .get("outline")
      ?.match(/^([\d.]+px)\s+(solid|dashed|dotted|double)\s+(.+)$/);
    const width = parseFloat(declarations.get("outline-width") || outline?.[1]),
      style = declarations.get("outline-style") || outline?.[2],
      color = (declarations.get("outline-color") || outline?.[3])?.replace(
        /var\((--[^)]+)\)/g,
        (_, name) => globalThis.getComputedStyle(active).getPropertyValue(name).trim(),
      ),
      box = active.getBoundingClientRect();
    thumbAudit = { declarations: [...declarations], appliedRules, width, style, color };
    if (
      width >= 2 &&
      style &&
      !["none", "hidden"].includes(style) &&
      color &&
      color !== "transparent"
    )
      indicator = {
        selector: selector(active),
        kind: "native-range-thumb",
        width,
        style,
        color,
        box: box.toJSON(),
        appliedRules,
        withinViewport:
          box.bottom > 0 &&
          box.right > 0 &&
          box.top < globalThis.innerHeight &&
          box.left < globalThis.innerWidth,
      };
  }
  return {
    menu,
    scope: scope === doc ? null : selector(scope),
    disclosure: scope.tagName === "DETAILS",
    expected: eligible.map(describe),
    active:
      active && active !== doc.body && active !== doc.documentElement ? describe(active) : null,
    focusVisible: active?.matches(":focus-visible") ?? false,
    focusWithin: active?.matches(":focus-within") ?? false,
    indicator,
    indicatorExposure:
      indicator &&
      (() => {
        const element = doc.querySelector(indicator.selector),
          box = element.getBoundingClientRect();
        const samples = [];
        for (const fx of [0.02, 0.25, 0.5, 0.75, 0.98])
          for (const fy of [0.02, 0.5, 0.98]) {
            const x = box.left + box.width * fx,
              y = box.top + box.height * fy;
            if (x < 0 || y < 0 || x >= globalThis.innerWidth || y >= globalThis.innerHeight)
              continue;
            const hit = doc.elementFromPoint(x, y);
            const transparentInputProxy =
              hit === active && Number(globalThis.getComputedStyle(hit).opacity) === 0;
            samples.push({
              x,
              y,
              exposed: Boolean(
                hit && (element.contains(hit) || hit.contains(element) || transparentInputProxy),
              ),
            });
          }
        return { anyExposed: samples.some((sample) => sample.exposed), samples };
      })(),
    nonmodalDialog,
    thumbAudit,
  };
}

export async function walk(page) {
  let initial = await page.evaluate(inspectFocus);
  if (initial.disclosure) {
    await reach(page, page.locator(initial.scope).locator(":scope > summary"), { backwards: true });
    initial = await page.evaluate(inspectFocus);
  }
  const backwards = await page.evaluate(
    () =>
      Boolean(globalThis.document.querySelector("[data-note-capture]:enabled")) &&
      !globalThis.document.querySelector("dialog[open], [aria-modal='true'], details[open]"),
  );
  const expected = new Map(initial.expected.map((row) => [row.selector, row]));
  const seen = new Map(),
    problems = [];
  let first;
  const record = (state) => {
    const key = state.active.selector;
    const sample = { ...state };
    delete sample.expected;
    seen.set(key, sample);
    if (state.active.ariaHidden) problems.push({ kind: "aria-hidden-focus", active: state.active });
    if (state.indicatorExposure && !state.indicatorExposure.anyExposed)
      problems.push({
        kind: "fully-obscured-focus-indicator",
        active: state.active,
        exposure: state.indicatorExposure,
      });
    if ((!state.focusVisible && !state.focusWithin) || !state.indicator?.withinViewport)
      problems.push({
        kind: "missing-visible-focus-ring",
        active: state.active,
        indicator: state.indicator,
      });
  };
  if (initial.active && expected.has(initial.active.selector)) {
    first = initial.active.selector;
    record(initial);
  }
  let moved = false;
  for (let step = 0; step < Math.min(600, expected.size * 3 + 15); step++) {
    await page.keyboard.press(initial.menu ? "ArrowDown" : backwards ? "Shift+Tab" : "Tab");
    const state = await page.evaluate(inspectFocus);
    if (!state.active) continue;
    if (initial.disclosure && state.scope !== initial.scope) break;
    const key = state.active.selector;
    if (!first) first = key;
    else if (key === first && moved) break;
    if (key !== first) moved = true;
    record(state);
    // A nonmodal popup dismisses on focus leaving it. Its ordinary background
    // controls have their own closed-popup state in the registry.
    if (initial.nonmodalDialog && [...expected.keys()].every((key) => seen.has(key))) break;
  }
  for (const [key, value] of expected)
    if (!seen.has(key)) problems.push({ kind: "unreachable-control", control: value });
  if (expected.size) assert(seen.size, "Keyboard walk must visit the surface");
  return {
    direction: initial.menu
      ? "menu ArrowDown"
      : backwards
        ? "reverse around the documented capture shortcut"
        : "forward",
    expected: [...expected.values()],
    visited: [...seen.values()],
    problems,
  };
}
