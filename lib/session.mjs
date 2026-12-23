import { existsSync } from "node:fs";
import { join } from "node:path";
import {
  agentFile,
  endedFile,
  isLink,
  safeId,
  sessionLock,
  stateDir,
  stateRoot,
} from "./app.mjs";
import { withLock } from "./lock.mjs";
import { files, remove, writeMark } from "./store.mjs";

export const isLinked = (ctx, kind) =>
  [stateRoot(ctx), stateDir(ctx, kind)].some(isLink);

const inAgents = (ctx, action) => {
  if (!isLinked(ctx, "agents")) action();
};

export const agentLock = (ctx, session, action) =>
  withLock(ctx, sessionLock(ctx, "agents", session), action);

export const hasEndedSession = (ctx, session) =>
  existsSync(endedFile(ctx, session));

export const sessionOver = (ctx, session, id) =>
  hasEndedSession(ctx, session) &&
  !existsSync(agentFile(ctx, session, id, "start"));

export const revive = (ctx, session) =>
  inAgents(ctx, () => remove(endedFile(ctx, session)));

export const endSession = (ctx, payload) => {
  const session = payload.session_id;
  const prefix = `${safeId(session)}__`;
  agentLock(ctx, session, () => {
    const own = [stateDir(ctx, "agents"), stateDir(ctx, "pending")].flatMap(
      (dir) =>
        files(dir)
          .filter((name) => name.startsWith(prefix))
          .map((name) => join(dir, name)),
    );
    if (own.length > 0) writeMark(endedFile(ctx, session));
    own.forEach(remove);
  });
};

export const forgetTerminal = (ctx, payload) => {
  const name = safeId(ctx.env.HC_TERMINAL_ID);
  if (ctx.harness.writesTerminal || !name || payload.agent_id) return;
  if (isLinked(ctx, "terminals")) return;
  try {
    remove(join(stateDir(ctx, "terminals"), `${name}.json`));
  } catch {
    return;
  }
};
