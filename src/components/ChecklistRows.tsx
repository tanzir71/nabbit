import { Fragment, useLayoutEffect, useMemo, useRef, useState, type ReactNode } from "react";
import "./checklistRows.css";

interface Props<T extends { id: string }> {
  items: readonly T[];
  render: (item: T, index: number) => ReactNode;
  revealItemId?: string;
}
const controls = (row: Element) => [
  ...row.querySelectorAll<HTMLElement>(
    "input:not(:disabled), textarea:not(:disabled), button:not(:disabled), [tabindex='0']",
  ),
];

// Small notes retain their original markup. Large lists mount a measured window
// plus the focused row, so scrolling never discards an in-progress edit.
export function ChecklistRows<T extends { id: string }>(props: Props<T>) {
  return props.items.length > 200 ? (
    <VirtualRows {...props} />
  ) : (
    <>
      {props.items.map((item, index) => (
        <Fragment key={item.id}>{props.render(item, index)}</Fragment>
      ))}
    </>
  );
}

function VirtualRows<T extends { id: string }>({ items, render, revealItemId }: Props<T>) {
  const viewport = useRef<HTMLDivElement>(null);
  const [heights, setHeights] = useState(() => new Map<string, number>());
  const revealed = useRef<string>();
  const textSizes = useRef(new WeakMap<HTMLTextAreaElement, string>());
  const pendingFocus = useRef<{ id: string; field: "first" | "last" | "editor" }>();
  const [view, setView] = useState({ top: 0, height: 320 });
  const [focused, setFocused] = useState<string>();
  const offsets = useMemo(() => {
    const result = [0];
    for (const item of items) result.push(result[result.length - 1] + (heights.get(item.id) ?? 36));
    return result;
  }, [items, heights]);
  const total = offsets[items.length];
  const top = Math.min(view.top, Math.max(0, total - view.height));
  // Binary search avoids scanning the full list on every scroll event.
  const at = (position: number) => {
    let low = 0,
      high = items.length;
    while (low < high) {
      const mid = (low + high) >>> 1;
      if (offsets[mid + 1] <= position) low = mid + 1;
      else high = mid;
    }
    return Math.min(low, items.length - 1);
  };
  const first = Math.max(0, at(top) - 4);
  const last = Math.min(items.length - 1, at(top + view.height) + 4);
  const indices = new Set(Array.from({ length: last - first + 1 }, (_, i) => first + i));
  const focusIndex = items.findIndex((item) => item.id === focused);
  if (focusIndex >= 0) indices.add(focusIndex);
  const visible = [...indices].sort((a, b) => a - b);
  const rowsKey = visible.map((index) => items[index].id).join("\0");
  const reveal = (index: number, field: "first" | "last" | "editor") => {
    const element = viewport.current;
    if (!element || !items[index]) return;
    pendingFocus.current = { id: items[index].id, field };
    setFocused(items[index].id);
    const height = element.clientHeight || 320;
    const next =
      offsets[index] < element.scrollTop
        ? offsets[index]
        : offsets[index + 1] > element.scrollTop + height
          ? offsets[index + 1] - height
          : element.scrollTop;
    element.scrollTop = Math.max(0, next);
    setView({ top: element.scrollTop, height });
  };
  const revealRef = useRef(reveal);
  revealRef.current = reveal;
  useLayoutEffect(() => {
    if (!revealItemId || revealed.current === revealItemId) return;
    const index = items.findIndex((item) => item.id === revealItemId);
    if (index >= 0) {
      revealed.current = revealItemId;
      revealRef.current(index, "editor");
    }
  }, [revealItemId, items]);
  useLayoutEffect(() => {
    const element = viewport.current;
    if (!element) return;
    const measure = () => {
      for (const field of element.querySelectorAll<HTMLTextAreaElement>(
        "textarea[data-checklist-autosize]",
      )) {
        const signature = `${field.clientWidth}\0${field.value}`;
        if (textSizes.current.get(field) !== signature) {
          textSizes.current.set(field, signature);
          field.style.height = "auto";
          field.style.height = `${Math.max(field.scrollHeight, parseFloat(getComputedStyle(field).lineHeight) || 18)}px`;
        }
      }
      const measured: [string, number][] = [];
      for (const row of element.querySelectorAll<HTMLElement>("[data-checklist-row]")) {
        const height = row.getBoundingClientRect().height;
        const id = row.dataset.checklistRow!;
        if (height > 0) measured.push([id, height]);
      }
      const height = element.clientHeight || 320;
      setView((previous) => (previous.height === height ? previous : { ...previous, height }));
      setHeights((previous) => {
        if (measured.every(([id, height]) => Math.abs((previous.get(id) ?? 36) - height) <= 0.5))
          return previous;
        const next = new Map(previous);
        for (const [id, height] of measured) next.set(id, height);
        return next;
      });
    };
    measure();
    if (typeof ResizeObserver === "undefined") return;
    const observer = new ResizeObserver(measure);
    observer.observe(element);
    for (const row of element.querySelectorAll("[data-checklist-row]")) observer.observe(row);
    return () => observer.disconnect();
  }, [rowsKey, items]);
  useLayoutEffect(() => {
    const pending = pendingFocus.current;
    if (!pending || !viewport.current) return;
    const row = [...viewport.current.querySelectorAll<HTMLElement>("[data-checklist-row]")].find(
      (element) => element.dataset.checklistRow === pending.id,
    );
    if (!row) return;
    const fields = controls(row);
    const target =
      pending.field === "last"
        ? fields.at(-1)
        : pending.field === "editor"
          ? (fields.find((field) => field.matches("textarea, input:not([type='checkbox'])")) ??
            fields[0])
          : fields[0];
    pendingFocus.current = undefined;
    target?.focus({ preventScroll: true });
  });
  return (
    <div
      ref={viewport}
      className="n-checklist-virtual"
      role="list"
      aria-label={`Checklist, ${items.length} items`}
      tabIndex={0}
      onScroll={(event) =>
        setView({
          top: event.currentTarget.scrollTop,
          height: event.currentTarget.clientHeight || 320,
        })
      }
      onBlurCapture={(event) => {
        if (
          !(event.relatedTarget instanceof Node) ||
          !event.currentTarget.contains(event.relatedTarget)
        )
          setFocused(undefined);
      }}
      onFocusCapture={(event) => {
        const row = (event.target as HTMLElement).closest<HTMLElement>("[data-checklist-row]");
        if (!row) return;
        setFocused(row.dataset.checklistRow);
      }}
      onKeyDownCapture={(event) => {
        if (event.target === event.currentTarget && (event.key === "Home" || event.key === "End")) {
          event.preventDefault();
          reveal(event.key === "Home" ? 0 : items.length - 1, "editor");
          return;
        }
        if (event.key !== "Tab" || event.altKey || event.ctrlKey || event.metaKey) return;
        const row = (event.target as HTMLElement).closest<HTMLElement>("[data-checklist-row]");
        if (!row) return;
        const fields = controls(row);
        if (event.target !== (event.shiftKey ? fields[0] : fields.at(-1))) return;
        const index = Number(row.dataset.index) + (event.shiftKey ? -1 : 1);
        if (index < 0 || index >= items.length) return;
        event.preventDefault();
        reveal(index, event.shiftKey ? "last" : "first");
      }}
    >
      <div className="n-checklist-space" style={{ height: total }}>
        {visible.map((index) => (
          <div
            key={items[index].id}
            data-checklist-row={items[index].id}
            data-index={index}
            role="listitem"
            aria-posinset={index + 1}
            aria-setsize={items.length}
            className="n-checklist-row"
            style={{ top: offsets[index] }}
          >
            {render(items[index], index)}
          </div>
        ))}
      </div>
    </div>
  );
}
