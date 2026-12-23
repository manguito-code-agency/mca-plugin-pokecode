import { statSync } from "node:fs";
import {
  acceptsPlans,
  isAppInstalled,
  isLink,
  modDir,
  readModel,
  stateRoot,
} from "./app.mjs";
import { otherHookFile } from "./coexist.mjs";
import { ANTIGRAVITY } from "./harnesses/antigravity.mjs";
import { isSwitchedOff } from "./host.mjs";

const UNPRINTABLE = /[\p{Cc}\p{Cf}\p{Zl}\p{Zp}]/gu;

export const printable = (text) => String(text).replace(UNPRINTABLE, "?");

const stateLine = (ctx) => {
  const root = stateRoot(ctx);
  if (isLink(root))
    return `State folder: ${root} is a link; nothing is written`;
  try {
    const mode = (statSync(root).mode & 0o777).toString(8);
    return `State folder: ${root} (mode ${mode})`;
  } catch {
    return `State folder: ${root} (not created yet; the first session creates it)`;
  }
};

const plansLine = (ctx) => {
  const model = readModel(ctx);
  if (model === null)
    return "Checklists under .agents/state: unknown, the app's Progress model was not found; the view counts as hidden";
  return acceptsPlans(model, "agents")
    ? "Checklists under .agents/state: the installed app reads them"
    : "Checklists under .agents/state: not shown, this PokeCode version does not read them; the view counts as hidden (tasks, approval and the Next line still show)";
};

export const inspect = (ctx) => {
  const installed = isAppInstalled(ctx);
  const other = otherHookFile(ctx);
  const agy = otherHookFile(ctx, ANTIGRAVITY);
  const lines = [
    installed
      ? `PokeCode: found at ${modDir(ctx)}`
      : `PokeCode: not found at ${modDir(ctx)}; the hook does nothing`,
    other
      ? `Another PokeCode hook is wired in ${other}; this plugin stays silent in Claude Code`
      : "Other PokeCode hook: none found",
    agy
      ? `Another PokeCode hook is wired in ${agy}; this plugin stays silent in Antigravity`
      : "Other PokeCode hook for Antigravity: none found",
    isSwitchedOff(ctx)
      ? "POKECODE_SKIP=1 is set; the hook does nothing"
      : "Off switch: not set",
    stateLine(ctx),
    ...(installed ? [plansLine(ctx)] : []),
  ];
  return { installed, lines: lines.map(printable) };
};
