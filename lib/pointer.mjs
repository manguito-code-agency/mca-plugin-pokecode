import { viewState } from "./app.mjs";
import { leadId } from "./host.mjs";
import { markApproval } from "./pointer/approval.mjs";
import { bindPath, onPlanMode } from "./pointer/binding.mjs";
import { changePointer, markSeen } from "./pointer/record.mjs";
import { bindShell } from "./pointer/shell.mjs";
import { onTaskUpdate, onTodos, taskEvent } from "./pointer/tasks.mjs";
import { cutLines, short } from "./text.mjs";

const NEXT_MAX_CHARS = 240;
const NEXT_LINE = /^[\s*_>]*Next:(.*)/;
const NEXT_LEAD = /^[\s*_]+/;

const onRead = (ctx, payload) => {
  if (payload.tool_name === "Read" && !payload.agent_id)
    bindPath(ctx, payload, "read");
};

const onPrompt = (ctx, payload) => {
  markApproval(ctx, payload);
  if (leadId(ctx) === null) return "";
  const state = viewState(ctx, payload);
  if (state === null) return "";
  return `${JSON.stringify({
    hookSpecificOutput: {
      hookEventName: "UserPromptSubmit",
      additionalContext: `PokeCode Progress view: ${state}`,
    },
  })}\n`;
};

const nextLineOf = (message) => {
  if (typeof message !== "string") return "";
  const lines = cutLines(message.slice(-20_000)).split(/\r?\n/);
  for (let index = lines.length - 1; index >= 0; index--) {
    const rest = NEXT_LINE.exec(lines[index])?.[1].replace(NEXT_LEAD, "");
    if (rest) return short(rest, NEXT_MAX_CHARS);
  }
  return "";
};

const onNext = (ctx, payload) => {
  if (payload.agent_id) return;
  const next = nextLineOf(payload.last_assistant_message);
  if (!next) return;
  changePointer(ctx, payload, (pointer) =>
    pointer.next === next ? null : { ...pointer, next },
  );
};

const onWrote = (ctx, payload) => bindPath(ctx, payload, "write");

const POST_TOOL = {
  Edit: onWrote,
  Write: onWrote,
  MultiEdit: onWrote,
  Bash: bindShell,
  ExitPlanMode: onPlanMode,
  TaskUpdate: onTaskUpdate,
  TodoWrite: onTodos,
};

const onPostTool = (ctx, payload) => {
  if (Object.hasOwn(POST_TOOL, payload.tool_name))
    POST_TOOL[payload.tool_name](ctx, payload);
};

const onFailedTool = (ctx, payload) => {
  if (payload.tool_name === "Bash") bindShell(ctx, payload);
};

const HANDLERS = {
  PreToolUse: onRead,
  PostToolUse: onPostTool,
  PostToolUseFailure: onFailedTool,
  UserPromptSubmit: onPrompt,
  TaskCreated: taskEvent("pending", "created"),
  TaskCompleted: taskEvent("done"),
  Stop: onNext,
};

const signOfLife = (ctx, payload) => {
  try {
    markSeen(ctx, payload);
  } catch {
    return;
  }
};

export const trackProgress = (ctx, payload) => {
  signOfLife(ctx, payload);
  return Object.hasOwn(HANDLERS, payload.hook_event_name)
    ? (HANDLERS[payload.hook_event_name](ctx, payload) ?? "")
    : "";
};
