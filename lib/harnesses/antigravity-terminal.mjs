import { basename, join } from "node:path";
import {
  MAX_AGE_MS,
  ensureStateDirs,
  safeId,
  sessionLock,
  stateDir,
} from "../app.mjs";
import { withLock } from "../lock.mjs";
import { CWD_LIMIT } from "../hook.mjs";
import { isLinked } from "../session.mjs";
import { prune, readJson, writeJson } from "../store.mjs";
import { transcriptIn } from "./antigravity.mjs";

const PROGRAM = "agy";
const REFRESH_MS = 60 * 1000;
const ANCESTORS_MAX = 6;
const PROCESS_LINE = /^\s*(\d+)\s+(\d+)\s+(.*)$/;

const processTable = (output) =>
  new Map(
    String(output)
      .split("\n")
      .map((line) => PROCESS_LINE.exec(line))
      .filter(Boolean)
      .map(([, pid, parent, command]) => [
        Number(pid),
        { parent: Number(parent), command },
      ]),
  );

const ancestorPid = (ctx) => {
  const table = processTable(ctx.processes());
  let pid = ctx.ppid;
  for (let step = 0; step < ANCESTORS_MAX && table.has(pid); step++) {
    const { parent, command } = table.get(pid);
    if (basename(command.trim()) === PROGRAM) return pid;
    pid = parent;
  }
  return null;
};

const programPid = (ctx) => {
  try {
    return ancestorPid(ctx);
  } catch {
    return null;
  }
};

const cwdOf = ({ cwd }) =>
  typeof cwd === "string" && cwd.length <= CWD_LIMIT ? cwd : null;

const isRecent = (ctx, known, session) =>
  known?.session === session &&
  known.harness === ctx.harness.id &&
  ctx.now() - known.at < REFRESH_MS;

export const recordTerminal = (ctx, payload) => {
  const name = safeId(ctx.env.HC_TERMINAL_ID);
  const session = payload.conversationId;
  if (!name || !session || safeId(session) !== session) return;
  if (isLinked(ctx, "terminals")) return;
  ensureStateDirs(ctx, "terminals");
  const path = join(stateDir(ctx, "terminals"), `${name}.json`);
  const missing = join(stateDir(ctx, "terminals"), `.${name}.missing`);
  withLock(ctx, sessionLock(ctx, "terminals", session), () => {
    if (isRecent(ctx, readJson(missing), session)) return;
    const known = readJson(path);
    if (isRecent(ctx, known, session) && ctx.isAlive(known.pid)) return;
    const pid = programPid(ctx);
    if (pid === null)
      return writeJson(ctx, missing, { session, at: ctx.now() });
    writeJson(ctx, path, {
      v: 1,
      session,
      pid,
      cwd: cwdOf(payload),
      transcript: transcriptIn(ctx, payload.transcriptPath, session),
      at: ctx.now(),
    });
    prune(ctx, stateDir(ctx, "terminals"), MAX_AGE_MS.terminals);
  });
};
