import { act, fireEvent, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { expect, it, vi } from "vitest";
import { ChecklistRows } from "./ChecklistRows";

const items = (count: number) =>
  Array.from({ length: count }, (_, index) => ({ id: `item-${index}`, text: `Row ${index + 1}` }));
function row(item: { id: string; text: string }, index: number) {
  return (
    <>
      <input aria-label={`Item ${index + 1}`} defaultValue={item.text} />
      <button type="button">Remove {index + 1}</button>
    </>
  );
}
it("retains the exact small-list markup through 200 rows and bounds a 10,000-row list", () => {
  const { rerender, container } = render(<ChecklistRows items={items(200)} render={row} />);
  expect(screen.queryByRole("list")).toBeNull();
  expect(container.querySelectorAll("input")).toHaveLength(200);
  rerender(<ChecklistRows items={items(10000)} render={row} />);
  expect(screen.getByRole("list", { name: "Checklist, 10000 items" })).toBeVisible();
  expect(container.querySelectorAll("input").length).toBeLessThan(30);
  expect(screen.queryByLabelText("Item 10000")).toBeNull();
  expect(screen.getByLabelText("Item 1").closest("[role=listitem]")).toHaveAttribute(
    "aria-setsize",
    "10000",
  );
});
it("scrolls to distant rows and retains the focused editor and its unsaved input", async () => {
  const user = userEvent.setup();
  const { container } = render(<ChecklistRows items={items(10000)} render={row} />);
  const first = screen.getByLabelText("Item 1");
  await user.click(first);
  await user.type(first, " ✨ العربية");
  fireEvent.scroll(screen.getByRole("list"), { target: { scrollTop: 180000 } });
  expect(screen.getByLabelText("Item 1")).toBe(first);
  expect(first).toHaveFocus();
  expect(first).toHaveValue("Row 1 ✨ العربية");
  expect(screen.getByLabelText("Item 5001")).toBeInTheDocument();
  expect(screen.queryByLabelText("Item 100")).toBeNull();
  expect(container.querySelectorAll("input").length).toBeLessThan(32);
});
it("Tabs across the virtual boundary in both directions without skipping IDs or trapping focus", async () => {
  const user = userEvent.setup();
  render(
    <>
      <button>Before</button>
      <ChecklistRows items={items(500)} render={row} />
      <button>After</button>
    </>,
  );
  act(() => screen.getByRole("button", { name: "Remove 13" }).focus());
  await user.tab();
  expect(screen.getByLabelText("Item 14")).toHaveFocus();
  await user.tab({ shift: true });
  expect(screen.getByRole("button", { name: "Remove 13" })).toHaveFocus();
  const list = screen.getByRole("list");
  act(() => list.focus());
  await user.keyboard("{End}");
  expect(screen.getByLabelText("Item 500")).toHaveFocus();
  await user.tab();
  expect(screen.getByRole("button", { name: "Remove 500" })).toHaveFocus();
  await user.tab();
  expect(screen.getByRole("button", { name: "After" })).toHaveFocus();
  act(() => list.focus());
  await user.keyboard("{Home}");
  expect(screen.getByLabelText("Item 1")).toHaveFocus();
  await user.tab({ shift: true });
  expect(list).toHaveFocus();
  await user.tab({ shift: true });
  expect(screen.getByRole("button", { name: "Before" })).toHaveFocus();
});
it("reveals a newly added stable ID once, without stealing focus again when other items change", () => {
  const source = items(500);
  const { rerender } = render(<ChecklistRows items={source} render={row} />);
  const added = [...source, { id: "added", text: "New" }];
  rerender(<ChecklistRows items={added} revealItemId="added" render={row} />);
  expect(screen.getByLabelText("Item 501")).toHaveFocus();
  const previous = screen.getByLabelText("Item 500");
  act(() => previous.focus());
  rerender(
    <ChecklistRows items={added.map((item) => ({ ...item }))} revealItemId="added" render={row} />,
  );
  expect(previous).toHaveFocus();
});
it("measures variable-height rows and disconnects its observer", () => {
  const disconnect = vi.fn();
  vi.stubGlobal(
    "ResizeObserver",
    class {
      observe() {}
      disconnect = disconnect;
    },
  );
  const bounds = vi
    .spyOn(HTMLElement.prototype, "getBoundingClientRect")
    .mockImplementation(function (this: HTMLElement) {
      return { height: this.dataset.checklistRow ? 80 : 0 } as DOMRect;
    });
  const { container, unmount } = render(<ChecklistRows items={items(1000)} render={row} />);
  expect((container.querySelector('[data-index="1"]') as HTMLElement).style.top).toBe("80px");
  expect(container.querySelectorAll("input").length).toBeLessThan(30);
  unmount();
  expect(disconnect).toHaveBeenCalled();
  bounds.mockRestore();
  vi.unstubAllGlobals();
});
