import { redact } from "./redact.mjs";

export { clip, cutLines } from "./clip.mjs";
export { isSecretLabel, redact } from "./redact.mjs";

export const SAY_MAX_CHARS = 240;

const LABEL_LIMIT = 80;
const OUTPUT_MAX_CHARS = 240;

export const plainLines = (text) =>
  redact(text)
    .replace(/```[\s\S]*?```/g, " ")
    .split(/\r?\n/)
    .map((line) =>
      line
        .replace(/\s+/g, " ")
        .trim()
        .replace(/!?\[([^[\]]*)\]\([^()[]*\)/g, "$1")
        .replace(/^(#{1,6}|>|[-*+]|\d{1,9}[.)]) /, "")
        .replace(/^[\s:|-]+$/, "")
        .replace(/\*\*|__|~~|`/g, "")
        .replace(/(^|\s)[*_]+(?=\S)/g, "$1")
        .replace(/(?<=[^\s*_])[*_]+(?=\s|$)/g, "")
        .replace(/\|/g, " ")
        .replace(/\s+/g, " ")
        .trim(),
    )
    .filter(Boolean);

export const plain = (text) =>
  plainLines(text).join("\n").slice(0, OUTPUT_MAX_CHARS);

export const spoken = (text) => {
  const line = plainLines(text).join(" ");
  if (line.length <= SAY_MAX_CHARS) return line;
  const cut = line.slice(0, SAY_MAX_CHARS - 1);
  const space = cut.lastIndexOf(" ");
  return `${(space > SAY_MAX_CHARS / 2 ? cut.slice(0, space) : cut).trimEnd()}…`;
};

export const label = (value) =>
  redact(value)
    .replace(/[^\w.:[\] -]/g, "")
    .slice(0, LABEL_LIMIT);

export const short = (text, max) => {
  const line = redact(text).replace(/\s+/g, " ").trim();
  return line.length > max ? `${line.slice(0, max - 1).trimEnd()}…` : line;
};
