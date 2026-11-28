export type NoteColor = "default" | "blue" | "purple" | "green" | "pink" | "gray";

// Keep the stored key intact so a future Tack colour survives unrelated edits.
export function noteColor(value?: string | null): NoteColor {
  return value === "blue" ||
    value === "purple" ||
    value === "green" ||
    value === "pink" ||
    value === "gray"
    ? value
    : "default";
}
