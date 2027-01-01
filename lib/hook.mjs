import { isAppInstalled, safeId } from "./app.mjs";
import { trackAgents, writeCue } from "./agents.mjs";
import { otherHookFile } from "./coexist.mjs";
import { bashCue, sessionCue } from "./cues.mjs";
import { isDaemonChat, isSwitchedOff } from "./host.mjs";
import { trackProgress } from "./pointer.mjs";

export const CWD_LIMIT = 4096;

const onBash = (ok) => (ctx, payload) => {
  if (payload.tool_name !== "Bash") return;
  const event = bashCue({
    command: payload.tool_input?.command,
    ok,
    agent: payload.agent_id,
    interrupt: payload.is_interrupt === true,
    background: payload.tool_input?.run_in_background === true,
  });
  writeCue(ctx, payload, event);
};

const onSession = (name) => (ctx, payload) =>
  writeCue(ctx, payload, sessionCue(name, payload, isDaemonChat(ctx)), null);

const CUES = {
  PostToolUse: onBash(true),
  PostToolUseFailure: onBash(false),
  SessionStart: onSession("SessionStart"),
  SessionEnd: onSession("SessionEnd"),
  PostCompact: onSession("PostCompact"),
  StopFailure: onSession("StopFailure"),
};

const trackCue = (ctx, payload) => {
  if (Object.hasOwn(CUES, payload.hook_event_name))
    CUES[payload.hook_event_name](ctx, payload);
};

export const quietly = (step, ctx, payload) => {
  try {
    return step(ctx, payload) ?? "";
  } catch {
    return "";
  }
};

const withShortFolder = (payload) =>
  typeof payload.cwd === "string" && payload.cwd.length <= CWD_LIMIT
    ? payload
    : { ...payload, cwd: null };

export const isActive = (ctx) =>
  !isSwitchedOff(ctx) && isAppInstalled(ctx) && !otherHookFile(ctx);

const isSessionId = (value) =>
  typeof value === "string" && value !== "" && safeId(value) === value;

export const runHook = (ctx, received) => {
  const payload = received && withShortFolder(received);
  if (!isSessionId(payload?.session_id)) return "";
  if (!isActive(ctx)) return "";
  const output = quietly(trackProgress, ctx, payload);
  quietly(trackCue, ctx, payload);
  quietly(trackAgents, ctx, payload);
  return output;
};
