import {
  MAX_AGE_MS,
  POINTER_VERSION,
  ensureStateDirs,
  pointerFile,
  sessionLock,
  stateDir,
} from "../app.mjs";
import { leadId } from "../host.mjs";
import { withLock } from "../lock.mjs";
import { prune, readJson, writeJson } from "../store.mjs";

const SEEN_EVERY_MS = 60_000;
const SEEN_AT_ONCE = new Set([
  "SessionStart",
  "UserPromptSubmit",
  "Stop",
  "StopFailure",
]);
const SEEN_WHEN_DUE = new Set([
  "PreToolUse",
  "PostToolUse",
  "PostToolUseFailure",
  "TaskCreated",
  "TaskCompleted",
]);

const isTopic = (entry) => typeof entry?.topic === "string";

const isTask = (task) => typeof task?.subject === "string";

const readPointer = (ctx, session) => {
  const known = readJson(pointerFile(ctx, session));
  if (known?.v !== POINTER_VERSION) return null;
  const { topics, tasks } = known;
  if (!Array.isArray(topics) || !Array.isArray(tasks)) return null;
  return {
    ...known,
    topics: topics.filter(isTopic),
    tasks: tasks.filter(isTask),
  };
};

const blankPointer = (ctx, payload) => ({
  v: POINTER_VERSION,
  session: payload.session_id,
  terminal: leadId(ctx),
  cwd: (payload.agent_id ? null : payload.cwd) ?? null,
  updated: 0,
  topics: [],
  approved: null,
  tasks: [],
  next: null,
});

const savePointer = (ctx, payload, pointer) => {
  writeJson(ctx, pointerFile(ctx, payload.session_id), {
    ...pointer,
    terminal: leadId(ctx) ?? pointer.terminal,
    cwd: (payload.agent_id ? null : payload.cwd) ?? pointer.cwd,
    updated: ctx.now(),
  });
  prune(ctx, stateDir(ctx, "progress"), MAX_AGE_MS.progress);
};

export const changePointer = (ctx, payload, change) => {
  const session = payload.session_id;
  ensureStateDirs(ctx, "progress");
  withLock(ctx, sessionLock(ctx, "progress", session), () => {
    const known = readPointer(ctx, session) ?? blankPointer(ctx, payload);
    const changed = change(known);
    if (changed) savePointer(ctx, payload, changed);
  });
};

const isDue = (ctx, pointer) =>
  typeof pointer?.seen !== "number" ||
  ctx.now() - pointer.seen >= SEEN_EVERY_MS;

const isCleared = (payload) =>
  !payload.agent_id &&
  payload.hook_event_name === "SessionStart" &&
  payload.source === "clear";

export const markSeen = (ctx, payload) => {
  const atOnce = SEEN_AT_ONCE.has(payload.hook_event_name);
  if (!atOnce && !SEEN_WHEN_DUE.has(payload.hook_event_name)) return;
  if (!atOnce && !isDue(ctx, readPointer(ctx, payload.session_id))) return;
  changePointer(ctx, payload, (pointer) => ({
    ...(isCleared(payload) ? blankPointer(ctx, payload) : pointer),
    seen: ctx.now(),
  }));
};
