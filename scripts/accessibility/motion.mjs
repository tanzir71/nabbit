// Inspect declared styles too: a short animation may finish before a keyboard
// walk ends, so looking only at currently running animations would miss it.
export function inspectMotion() {
  const geometry =
    /^(transform|translate|rotate|scale|width|height|left|right|top|bottom|margin|padding|border-radius)/;
  const frames = new Map();
  const visit = (rules) => {
    for (const rule of rules) {
      if (rule.type === globalThis.CSSRule.KEYFRAMES_RULE) {
        const props = new Set();
        for (const frame of rule.cssRules)
          for (const property of frame.style) if (geometry.test(property)) props.add(property);
        frames.set(rule.name, [...props]);
      } else if (rule.cssRules) visit(rule.cssRules);
    }
  };
  for (const sheet of globalThis.document.styleSheets) visit(sheet.cssRules);
  const seconds = (value) =>
    value.split(",").map((part) => parseFloat(part) * (part.trim().endsWith("ms") ? 0.001 : 1));
  const issues = [],
    declarations = [];
  for (const el of globalThis.document.querySelectorAll("*")) {
    if (
      !el.getClientRects().length ||
      el.closest("[inert]") ||
      (el.checkVisibility && !el.checkVisibility())
    )
      continue;
    const style = globalThis.getComputedStyle(el);
    if (style.visibility === "hidden") continue;
    const transitions = style.transitionProperty.split(",").map((s) => s.trim()),
      durations = seconds(style.transitionDuration);
    const moving = transitions.filter(
      (p, i) =>
        ((p === "all" || geometry.test(p)) && durations[i % durations.length] > 0) ||
        (p === "opacity" && durations[i % durations.length] > 0.12),
    );
    if (moving.length)
      issues.push({
        kind: "reduced-motion-transition",
        tag: el.tagName,
        class: el.className,
        properties: moving,
        duration: style.transitionDuration,
      });
    for (const [i, name] of style.animationName
      .split(",")
      .map((s) => s.trim())
      .entries()) {
      if (name === "none") continue;
      const duration = seconds(style.animationDuration)[
        i % seconds(style.animationDuration).length
      ];
      declarations.push({
        name,
        duration,
        properties: frames.get(name) ?? [],
        tag: el.tagName,
        class: el.className,
      });
      if (
        (frames.get(name)?.length && duration > 0) ||
        duration > 0.12 ||
        style.animationIterationCount === "infinite"
      )
        issues.push({
          kind: "reduced-motion-animation",
          name,
          duration,
          properties: frames.get(name) ?? [],
          tag: el.tagName,
          class: el.className,
        });
    }
  }
  return {
    preference: globalThis.matchMedia("(prefers-reduced-motion: reduce)").matches,
    declarations,
    issues,
  };
}
