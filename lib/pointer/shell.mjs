import { statSync } from "node:fs";
import { isAbsolute, join } from "node:path";
import { clip } from "../text.mjs";
import { bindingOf, withBinding } from "./binding.mjs";
import { onlyReads } from "./readonly.mjs";
import { changePointer } from "./record.mjs";

const CHANGED_WITHIN_MS = 10_000;
const COMMAND_LIMIT = 20_000;
const FOLDERS_MAX = 5;
const NAMES_MAX = 20;
const QUOTED = /"([^"\n]*)"|'([^'\n]*)'/g;
const SEPARATORS = /[\s"'`;|&<>()=]+/;
const CD =
  /(?:^|[;&|(\n])[ \t]*cd[ \t]+(?:"([^"\n]*)"|'([^'\n]*)'|([^\s"';&|<>()]+))/g;
const TOPIC_FOLDER = /(?:plans|human-plan)\//;
const GLOB = /[*?{[]/;

const resolved = (word, folder) => {
  if (isAbsolute(word) || word.startsWith("~/")) return word;
  return folder ? join(folder, word) : "";
};

const foldersOf = (command, cwd) => {
  const folders = [cwd];
  for (const [, double, single, bare] of command.matchAll(CD)) {
    if (folders.length >= FOLDERS_MAX) break;
    folders.push(resolved(double ?? single ?? bare, folders.at(-1)));
  }
  return folders.filter(Boolean);
};

const mayBeTopic = (word) => word.endsWith(".md") && TOPIC_FOLDER.test(word);

const namesIn = (command) => {
  const quoted = [...command.matchAll(QUOTED)].map(
    ([, double, single]) => double ?? single,
  );
  const words = [...quoted, ...command.split(SEPARATORS)];
  const named = words.filter((word) => mayBeTopic(word) && !GLOB.test(word));
  return [...new Set(named)];
};

const namedBy = (ctx, payload) => {
  const command = clip(payload.tool_input?.command, COMMAND_LIMIT);
  const names = namesIn(command);
  if (names.length === 0 || names.length > NAMES_MAX) return [];
  const folders = foldersOf(command, payload.cwd);
  const found = names.flatMap((name) =>
    (folders.length > 0 ? folders : [null]).map((folder) =>
      bindingOf(ctx, resolved(name, folder)),
    ),
  );
  return found.filter(Boolean);
};

const hasJustChanged = (ctx, { path }) => {
  try {
    const stat = statSync(path);
    return (
      stat.isFile() && Math.abs(ctx.now() - stat.mtimeMs) <= CHANGED_WITHIN_MS
    );
  } catch {
    return false;
  }
};

export const bindShell = (ctx, payload) => {
  if (payload.agent_id) return;
  if (onlyReads(payload.tool_input?.command, COMMAND_LIMIT)) return;
  const named = namedBy(ctx, payload);
  if (new Set(named.map((binding) => binding.topic)).size !== 1) return;
  const changed = named.filter((binding) => hasJustChanged(ctx, binding));
  if (changed.length === 0) return;
  const at = ctx.now();
  changePointer(ctx, payload, (pointer) => {
    const next = changed.reduce(
      (known, binding) => withBinding(known, binding, "write", at) ?? known,
      pointer,
    );
    return next === pointer ? null : next;
  });
};
