import { cutLines } from "./clip.mjs";
import { hidesAfter, isSecretName, staysReadable } from "./secret-names.mjs";
import {
  REDACTED,
  SECRET_VALUE,
  UNSEEN_CHARS,
  YAML_BLOCK,
  applyRules,
  quotedBody,
  withoutKeys,
} from "./secret-rules.mjs";

const WHOLE_LINE_NAME = /authorization|cookie|credential|creds/i;
const NAMED =
  /(?<![A-Za-z0-9_ñÑ])([A-Za-z_][\wñÑ-]{0,80})(\\?["'`*~]{0,3} ?(?::(?: ?(?:string|String|str))? ?=|=>|[:=])[`*~_]{0,3} ?(?:\\(?=["']))?)/g;
const VALUE = new RegExp(
  `(?:[Bb]asic )?${SECRET_VALUE}(?: / (?![\\w-]{1,40}[:=])${SECRET_VALUE})?`,
  "y",
);
const SPAN_VALUE = new RegExp(quotedBody("`").replace(/\*$/, "+"), "y");
const TRAILING_TICKS = /`{1,3}$/;
const REST_OF_LINE = /[^\n]+/y;
const SPACES = /[^\S\n]+/g;
const CELL_MARKS = /[*`~"']/g;
const LABEL_CELL = /^[\wñÑ-]{1,40}:?$/;
const BASE64_KEY = /(?<![A-Za-z0-9+/])[A-Za-z0-9+/]{40}(?![A-Za-z0-9+/])/g;
const LONG_WORD = /[A-Za-z0-9_-]{16,}/g;
const LONG_TOKEN_CHARS = 24;
const ACCESS_KEY_ID = /^(?:AKIA|ASIA)[0-9A-Z]{16}$/;
const BASE32 = /^[A-Z2-7]+$/;
const HEX_LIKE = /^[0-9a-fA-F-]+$/;

const valueAt = (text, match) => {
  const [head, name, separator] = match;
  const end = match.index + head.length;
  const openedBefore =
    text[match.index - 1] === "`" && !head.includes("`") && isSecretName(name);
  const start = end - (TRAILING_TICKS.exec(separator)?.[0].length ?? 0);
  if (WHOLE_LINE_NAME.test(name)) return { start, pattern: REST_OF_LINE };
  return { start, pattern: openedBefore ? SPAN_VALUE : VALUE };
};

const maskNamed = (text) => {
  let masked = "";
  let from = 0;
  for (const match of text.matchAll(NAMED)) {
    const [, name, separator] = match;
    if (match.index < from || !hidesAfter(name, separator)) continue;
    const { start, pattern } = valueAt(text, match);
    pattern.lastIndex = start;
    const value = pattern.exec(text);
    if (!value || staysReadable(name, separator, value[0])) continue;
    masked += `${text.slice(from, start)}${REDACTED}`;
    from = start + value[0].length;
  }
  return masked + text.slice(from);
};

export const isSecretLabel = (cell) => {
  const bare = cell.replace(CELL_MARKS, "").trim();
  return LABEL_CELL.test(bare) && isSecretName(bare);
};

const cellsOf = (line) =>
  line.split(/(\||`[^`]*`)/).reduce(
    (cells, part) => {
      if (part === "|") {
        cells.push("");
        return cells;
      }
      cells[cells.length - 1] += part;
      return cells;
    },
    [""],
  );

const hidesCell = (label, value) => {
  if (!value || !isSecretLabel(label)) return false;
  return !staysReadable(
    label.replace(CELL_MARKS, "").replace(":", "").trim(),
    ":",
    value,
  );
};

const maskRow = (line) => {
  if (!line.trimStart().startsWith("|")) return line;
  return cellsOf(line)
    .map((cell, index, cells) =>
      index > 0 && hidesCell(cells[index - 1], cell.trim())
        ? ` ${REDACTED} `
        : cell,
    )
    .join("|");
};

const mixesCases = (word) =>
  /[a-z]/.test(word) && /[A-Z]/.test(word) && /\d/.test(word);

const isSecretWord = (word) => {
  if (ACCESS_KEY_ID.test(word)) return true;
  if (!/\d/.test(word) || !/[A-Za-z]/.test(word)) return false;
  if (BASE32.test(word)) return true;
  if (word.length < LONG_TOKEN_CHARS) return false;
  if (
    word.split(/[-_]/).some((part) => part.length >= 20 && /\d.*\d/.test(part))
  )
    return true;
  return HEX_LIKE.test(word) || (/[a-z]/.test(word) && /[A-Z]/.test(word));
};

const hideBlock = (match, indent, head, name) =>
  isSecretName(name) ? `${indent}${head} ${REDACTED}\n` : match;

export const redact = (text) => {
  const whole = withoutKeys(String(text ?? "").replace(UNSEEN_CHARS, ""));
  const lines = cutLines(whole)
    .replace(YAML_BLOCK, hideBlock)
    .replace(SPACES, " ");
  return maskNamed(applyRules(lines).split("\n").map(maskRow).join("\n"))
    .replace(BASE64_KEY, (word) => (mixesCases(word) ? REDACTED : word))
    .replace(LONG_WORD, (word) => (isSecretWord(word) ? REDACTED : word));
};
