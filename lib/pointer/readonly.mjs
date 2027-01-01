import { commandSegments } from "../cues.mjs";

const QUOTED_OR_COMMENT =
  /\\[\s\S]|'[^']*'|"(?:\\[\s\S]|[^"\\])*"|(?<![^\s;&|()])#[^\n]*/g;
const DISCARDED =
  /(?:(?:(?<!\d)\d+|&)?>{1,2}[ \t]*\/dev\/null|(?:(?<!\d)\d+)?>&(?:\d+|-))(?![^\s;&|()])/g;
const UNSURE = /[>`'"]|<<|\$\(|<\(|(?<!&)&(?!&)/;
const RUNS_INSIDE = /^".*(?:`|\$\()/s;
const READERS = [
  /^(?:cat|head|tail|more|grep|ls|wc|stat|diff)(?:\s|$)/,
  /^less(?!.*\s(?:-[A-Za-z]*[oO]|--log-file))(?:\s|$)/,
  /^rg(?!.*\s--pre(?:[\s=]|$))(?:\s|$)/,
  /^git(?:\s+(?:-C\s+\S+|--no-pager))*\s+(?:diff|log|show|status)(?!.*\s--(?:output|ext-diff))(?:\s|$)/,
];

const masked = (part) => {
  if (part === "\\\n") return " ";
  if (part.startsWith("#")) return "";
  return RUNS_INSIDE.test(part) ? "`" : "_";
};

export const onlyReads = (command, limit) => {
  if (typeof command !== "string" || command.length > limit) return false;
  const bare = command
    .replace(QUOTED_OR_COMMENT, masked)
    .replace(DISCARDED, " ");
  if (UNSURE.test(bare)) return false;
  return commandSegments(bare).every((segment) =>
    READERS.some((reader) => reader.test(segment)),
  );
};
