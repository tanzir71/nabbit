// Resolve axe's overlapping-background or short numeric-label uncertainty without changing the page or
// disabling a rule. Visible text must contrast with its own opaque surface;
// unrelated covering elements must have an opaque surface of their own.
export function reviewContrast(incomplete) {
  const css = globalThis.getComputedStyle;
  const rgb = (value) => {
    const match = value.match(/^rgba?\(([^)]+)\)$/);
    if (!match) throw new Error(`Unresolved contrast colour: ${value}`);
    const channels = match[1].split(/[,\s/]+/).map(Number);
    if (channels.length === 3) channels.push(1);
    if (
      channels.length !== 4 ||
      !channels.every(Number.isFinite) ||
      channels.slice(0, 3).some((channel) => channel < 0 || channel > 255) ||
      channels[3] < 0 ||
      channels[3] > 1
    )
      throw new Error(`Unresolved contrast channels: ${value}`);
    return channels;
  };
  const surface = (element, excludedDescendant) => {
    for (let el = element; el; el = el.parentElement) {
      if (excludedDescendant && el.contains(excludedDescendant)) break;
      const style = css(el);
      if (style.backgroundImage !== "none")
        throw new Error(`Unresolved image background: ${el.className}`);
      const color = rgb(style.backgroundColor);
      if (color[3] === 1)
        return { tag: el.tagName, classes: el.className, color: color.slice(0, 3) };
      if (color[3] !== 0) throw new Error("Unresolved translucent background");
    }
    throw new Error(
      `No independent opaque background for ${element.tagName}.${element.className}; text ${excludedDescendant?.tagName}.${excludedDescendant?.className}`,
    );
  };
  const luminance = (color) => {
    const channels = color.map((channel) => {
      const s = channel / 255;
      return s <= 0.04045 ? s / 12.92 : ((s + 0.055) / 1.055) ** 2.4;
    });
    return channels[0] * 0.2126 + channels[1] * 0.7152 + channels[2] * 0.0722;
  };
  const reviews = [];
  for (const rule of incomplete) {
    if (rule.id !== "color-contrast") throw new Error(`Unresolved axe rule: ${rule.id}`);
    for (const node of rule.nodes) {
      if (node.target.length !== 1 || typeof node.target[0] !== "string")
        throw new Error("Contrast review requires a single document selector");
      const checks = [...node.any, ...node.all, ...node.none];
      if (
        !checks.length ||
        checks.some(
          (check) =>
            check.id !== "color-contrast" ||
            !["bgOverlap", "shortTextContent"].includes(check.data?.messageKey),
        )
      )
        throw new Error(`Unresolved contrast reason: ${node.target[0]}`);
      const el = globalThis.document.querySelector(node.target[0]);
      if (!el) throw new Error(`Missing contrast target: ${node.target[0]}`);
      if (
        checks.some((check) => check.data.messageKey === "shortTextContent") &&
        !/^\d{1,2}$/.test(el.textContent.trim())
      )
        throw new Error(`Unresolved short content: ${node.target[0]}`);
      for (let ancestor = el; ancestor; ancestor = ancestor.parentElement) {
        const style = css(ancestor);
        if (
          Number(style.opacity) !== 1 ||
          style.filter !== "none" ||
          style.mixBlendMode !== "normal"
        )
          throw new Error(`Unresolved compositing: ${node.target[0]}`);
      }
      const backdrop = surface(el);
      const foreground = rgb(css(el).color);
      const blended = foreground
        .slice(0, 3)
        .map(
          (channel, index) => channel * foreground[3] + backdrop.color[index] * (1 - foreground[3]),
        );
      const a = luminance(blended),
        b = luminance(backdrop.color),
        ratio = (Math.max(a, b) + 0.05) / (Math.min(a, b) + 0.05),
        required = Math.max(
          ...checks.map((check) => Number.parseFloat(check.data.expectedContrastRatio)),
        );
      if (!Number.isFinite(required) || ratio < required)
        throw new Error(`Contrast ${ratio.toFixed(3)} < ${required}: ${node.target[0]}`);
      const range = globalThis.document.createRange();
      range.selectNodeContents(el);
      const elementBox = el.getBoundingClientRect(),
        textBox = range.getBoundingClientRect();
      const box = {
        left: Math.max(elementBox.left, textBox.left),
        top: Math.max(elementBox.top, textBox.top),
        right: Math.min(elementBox.right, textBox.right),
        bottom: Math.min(elementBox.bottom, textBox.bottom),
      };
      for (let ancestor = el.parentElement; ancestor; ancestor = ancestor.parentElement) {
        const style = css(ancestor),
          clip = ancestor.getBoundingClientRect();
        if (style.overflowX !== "visible") {
          box.left = Math.max(box.left, clip.left);
          box.right = Math.min(box.right, clip.right);
        }
        if (style.overflowY !== "visible") {
          box.top = Math.max(box.top, clip.top);
          box.bottom = Math.min(box.bottom, clip.bottom);
        }
      }
      box.width = Math.max(0, box.right - box.left);
      box.height = Math.max(0, box.bottom - box.top);
      const occlusionSamples = [];
      for (const fx of [0.05, 0.5, 0.95])
        for (const fy of [0.05, 0.5, 0.95]) {
          const x = box.left + box.width * fx,
            y = box.top + box.height * fy;
          if (x < 0 || y < 0 || x >= globalThis.innerWidth || y >= globalThis.innerHeight) continue;
          const hit = globalThis.document.elementFromPoint(x, y);
          if (!hit) throw new Error("Missing contrast sample");
          const related = el.contains(hit) || hit.contains(el);
          occlusionSamples.push({
            x,
            y,
            kind: related ? "text-surface" : "opaque-cover",
            surface: related ? backdrop : surface(hit, el),
          });
        }
      reviews.push({
        target: node.target,
        sampledTextBox: box,
        text: el.textContent.trim(),
        reasons: checks.map((check) => check.data.messageKey),
        foreground,
        backdrop,
        contrastRatio: ratio,
        requiredContrastRatio: required,
        occlusionSamples,
        resolution:
          "Visible text retains this opaque backdrop; sampled covering content is independently opaque",
      });
    }
  }
  return reviews;
}
