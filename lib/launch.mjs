import { join } from "node:path";
import {
  agentFile,
  pendingFile,
  safeId,
  sessionLock,
  stateDir,
} from "./app.mjs";
import { take, withLock } from "./lock.mjs";
import { agentLock, revive, sessionOver } from "./session.mjs";
import { files, readJson, remove, writeJson } from "./store.mjs";
import { spoken } from "./text.mjs";

const PENDING_CLAIM_WINDOW_MS = 30 * 1000;
const PLAIN_ID = /^[a-zA-Z0-9_-]+$/;

export const startLine = (description) =>
  spoken(description ? `On it: ${description}` : "On it!");

const pendingLock = (ctx, session, action) =>
  withLock(ctx, sessionLock(ctx, "pending", session), action);

const pendingNames = (ctx, session) => {
  const prefix = `${safeId(session)}__`;
  return files(stateDir(ctx, "pending")).filter(
    (name) => name.startsWith(prefix) && name.endsWith(".json"),
  );
};

export const queueLaunch = (ctx, payload, type, description) => {
  const at = ctx.now();
  revive(ctx, payload.session_id);
  writeJson(
    ctx,
    pendingFile(ctx, payload.session_id, at, payload.tool_use_id),
    { type, description, at },
  );
};

const queuedFor = (ctx, session, type) => {
  const oldest = ctx.now() - PENDING_CLAIM_WINDOW_MS;
  return pendingNames(ctx, session)
    .map((name) => join(stateDir(ctx, "pending"), name))
    .map((path) => ({ path, pending: readJson(path) }))
    .filter(({ pending }) => pending?.type === type && pending.at >= oldest);
};

export const claimDescription = (ctx, session, type) =>
  pendingLock(ctx, session, () => {
    const queued = queuedFor(ctx, session, type);
    if (queued.length === 0) return "";
    const [first] = queued;
    const certain = queued.every(
      ({ pending }) =>
        !pending.shared && pending.description === first.pending.description,
    );
    if (!certain) {
      for (const { path, pending } of queued)
        writeJson(ctx, path, { ...pending, shared: true });
      return "";
    }
    if (queued.length === 1 && !take(ctx, first.path)) return "";
    return spoken(first.pending.description);
  });

const dropPending = (ctx, session, toolUseId) => {
  const suffix = `__${safeId(toolUseId)}.json`;
  pendingLock(ctx, session, () => {
    for (const name of pendingNames(ctx, session))
      if (name.endsWith(suffix)) remove(join(stateDir(ctx, "pending"), name));
  });
};

const nameHelper = (ctx, payload, id, description, retype) => {
  const file = (kind) => agentFile(ctx, payload.session_id, id, kind);
  const start = readJson(file("start"));
  if (!start) return false;
  const stale = retype.type !== undefined && retype.type !== start.type;
  if (start.description === description && !stale) return false;
  writeJson(ctx, file("start"), { ...start, ...retype, description });
  if (start.description === description) return false;
  const done = readJson(file("done"));
  if (done && done.ended >= start.started) return false;
  return readJson(file("say"))?.kind === "start";
};

export const onLaunched = (ctx, payload, writeLine, retype) => {
  const response = payload.tool_response;
  const id = response?.agentId ?? response?.agent_id;
  if (typeof id !== "string" || !PLAIN_ID.test(id)) return;
  const session = payload.session_id;
  const description = spoken(
    response.description || payload.tool_input?.description,
  );
  agentLock(ctx, session, () => {
    dropPending(ctx, session, payload.tool_use_id);
    if (sessionOver(ctx, session, id)) return;
    writeJson(ctx, agentFile(ctx, session, id, "named"), {
      description,
      ...(retype.type ? { type: retype.type } : {}),
    });
    if (nameHelper(ctx, payload, id, description, retype))
      writeLine(ctx, payload, id, {
        agent: id,
        kind: "start",
        text: startLine(description),
      });
  });
};
