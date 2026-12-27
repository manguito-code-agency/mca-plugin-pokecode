import { clip } from "../clip.mjs";
import { redact } from "../redact.mjs";
import { withoutKeys } from "../secret-rules.mjs";

const TEXT_MAX_CHARS = 20000;
const LINE_MAX_CHARS = 2000;
const UNLABELLED_CHARS = 500;

const afterSpace = (text) => {
  const space = text.search(/\s/);
  return space < 0 ? "" : text.slice(space + 1);
};

const endOfLine = (tail) => {
  const window = afterSpace(tail.slice(1 - LINE_MAX_CHARS));
  return afterSpace(redact(window).slice(UNLABELLED_CHARS));
};

const tailOf = (raw, size) => {
  const text = raw.trimEnd();
  const wide = text.slice(-size - LINE_MAX_CHARS);
  const cut = text.length > wide.length ? wide.indexOf("\n") : -1;
  const tail = redact(wide.slice(Math.max(cut + 1 - LINE_MAX_CHARS, 0))).slice(
    -size,
  );
  const end = tail.indexOf("\n");
  if (end >= 0) return tail.slice(end + 1);
  const last = text.slice(-size);
  return last.includes("\n") ? "" : endOfLine(last);
};

const ends = (raw) => {
  const half = TEXT_MAX_CHARS / 2;
  const safe = withoutKeys(raw);
  return `${clip(safe, half)}\n${tailOf(safe, half - 1)}`;
};

export const capped = (text) => {
  const raw = typeof text === "string" ? text : "";
  const kept = raw.length > TEXT_MAX_CHARS ? ends(raw) : raw;
  return kept
    .split("\n")
    .map((line) => clip(line, LINE_MAX_CHARS))
    .join("\n");
};

export const cappedText = (value) =>
  typeof value === "string" ? capped(value) : undefined;

export const cappedPrompt = (value) =>
  typeof value === "string" ? value.slice(0, LINE_MAX_CHARS) : undefined;
