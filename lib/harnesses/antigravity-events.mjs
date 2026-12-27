import { existsSync } from "node:fs";
import { agentFile } from "../app.mjs";
import { readJson } from "../store.mjs";
import {
  assistantRecords,
  reportOf,
  transcriptRecords,
} from "../transcript.mjs";
import { cappedPrompt, cappedText } from "./antigravity-caps.mjs";
import { lastTurn, transcriptIn } from "./antigravity.mjs";

const HELPER_TYPE = "general-purpose";
const HANDBACK_TOOL = "SubagentHandback";
const LAUNCH_TOOL = "invoke_subagent";
const EXIT_CODE = /^Command exited with code (\d+)/m;
const LAUNCHED_ID = /"conversationId":\s*"([A-Za-z0-9_-]{1,80})"/;

const [TYPED, WAKE_UP, UNSURE] = ["typed", "wake-up", "unsure"];

const TOOL_NAMES = {
  read_file: "Read",
  view_file: "Read",
  write_file: "Write",
  write_to_file: "Write",
  edit_file: "Edit",
  replace_file_content: "Edit",
  multi_replace_file_content: "Edit",
  run_command: "Bash",
  grep_search: "Grep",
  find_by_name: "Glob",
  list_dir: "Glob",
  search_web: "WebSearch",
  read_url_content: "WebFetch",
  send_message: HANDBACK_TOOL,
};

const textOrNone = (value) => (typeof value === "string" ? value : undefined);

const inputOf = (args) => ({
  file_path: cappedText(args.Path ?? args.TargetFile ?? args.AbsolutePath),
  command: cappedText(args.CommandLine),
  description: cappedText(args.toolSummary),
  pattern: cappedText(args.Query ?? args.Pattern),
});

const hasFailed = (payload) => {
  if (payload.error) return true;
  const code = EXIT_CODE.exec(String(payload.result ?? ""))?.[1];
  return code !== undefined && code !== "0";
};

const event = (name, base, fields = {}) => ({
  ...base,
  ...fields,
  hook_event_name: name,
});

const launchEvents = (payload, base, args) => {
  const id = LAUNCHED_ID.exec(String(payload.result ?? ""))?.[1];
  if (!id) return [];
  const launch = {
    tool_name: "Agent",
    tool_use_id: textOrNone(payload.toolCall.id),
    tool_input: {
      subagent_type: cappedText(args.TypeName),
      description: cappedText(args.Role),
    },
  };
  return [
    ...(args.Role ? [event("PreToolUse", base, launch)] : []),
    event("PostToolUse", base, {
      ...launch,
      tool_response: { agentId: id, namedType: cappedText(args.TypeName) },
    }),
  ];
};

const toolEvents = (payload, base) => {
  const name = textOrNone(payload.toolCall?.name) ?? "";
  const args = payload.toolCall?.args ?? {};
  if (name === LAUNCH_TOOL) return launchEvents(payload, base, args);
  const call = {
    tool_name: Object.hasOwn(TOOL_NAMES, name) ? TOOL_NAMES[name] : name,
    tool_use_id: textOrNone(payload.toolCall?.id),
    tool_input: inputOf(args),
  };
  return [
    event("PreToolUse", base, call),
    event(
      hasFailed(payload) ? "PostToolUseFailure" : "PostToolUse",
      base,
      call,
    ),
  ];
};

const lastReply = (ctx, base) => {
  const records = transcriptRecords(ctx, base.transcript_path);
  return reportOf(assistantRecords(lastTurn(records)?.after ?? records));
};

const isAnswered = (records) =>
  assistantRecords(records).length > 0 ||
  records.some((record) => record?.type === "SYSTEM_MESSAGE");

const turnKind = (ctx, payload, base) => {
  if (payload.initialNumSteps <= 1) return TYPED;
  const records = transcriptRecords(ctx, base.transcript_path);
  const turn = lastTurn(records);
  if (!turn) return records.length > 0 ? WAKE_UP : UNSURE;
  if (turn.input !== (textOrNone(payload.lastUserInput) ?? "").trim())
    return UNSURE;
  return isAnswered(turn.after) ? WAKE_UP : TYPED;
};

const promptEvents = (ctx, payload, base) => {
  const kind = turnKind(ctx, payload, base);
  if (kind === WAKE_UP) return [];
  const prompt =
    kind === TYPED ? cappedPrompt(payload.lastUserInput) : undefined;
  return [event("UserPromptSubmit", base, { prompt })];
};

const LEAD_EVENTS = {
  SessionStart: (ctx, payload, base) => [
    event("SessionStart", base, { source: "startup" }),
  ],
  PreInvocation: (ctx, payload, base) =>
    payload.invocationNum === 0 ? promptEvents(ctx, payload, base) : [],
  PostToolUse: (ctx, payload, base) => toolEvents(payload, base),
  Stop: (ctx, payload, base) => [
    event("Stop", base, { last_assistant_message: lastReply(ctx, base) }),
    ...(payload.error ? [event("StopFailure", base)] : []),
  ],
};

const restarts = (ctx, payload, done, started) =>
  Boolean(done && started && done.ended >= started.started) &&
  payload.hookEventName === "PreInvocation" &&
  payload.invocationNum === 0 &&
  payload.initialNumSteps > 0;

const helperEvents = (ctx, payload, base) => {
  const file = (kind) => agentFile(ctx, base.session_id, base.agent_id, kind);
  const started = readJson(file("start"));
  const idle = payload.hookEventName === "Stop" && payload.fullyIdle !== false;
  const begins =
    !existsSync(file("start")) ||
    restarts(ctx, payload, readJson(file("done")), started);
  const type = started?.type ?? readJson(file("named"))?.type ?? HELPER_TYPE;
  const own = { ...base, agent_type: type };
  return [
    ...(begins ? [event("SubagentStart", own)] : []),
    ...(payload.hookEventName === "PostToolUse"
      ? toolEvents(payload, own)
      : []),
    ...(idle ? [event("SubagentStop", own)] : []),
  ];
};

export const isHelper = (payload) =>
  typeof payload.rootConversationId === "string" &&
  payload.rootConversationId !== "" &&
  payload.rootConversationId !== payload.conversationId;

const ownLog = (ctx, payload) =>
  transcriptIn(ctx, payload.transcriptPath, payload.conversationId) ??
  undefined;

export const coreEvents = (ctx, payload) => {
  const name = payload.hookEventName;
  if (isHelper(payload))
    return helperEvents(ctx, payload, {
      session_id: payload.rootConversationId,
      agent_id: payload.conversationId,
      agent_transcript_path: ownLog(ctx, payload),
      cwd: payload.cwd ?? null,
      model: textOrNone(payload.modelName),
    });
  if (!Object.hasOwn(LEAD_EVENTS, name)) return [];
  return LEAD_EVENTS[name](ctx, payload, {
    session_id: payload.conversationId,
    transcript_path: ownLog(ctx, payload),
    cwd: payload.cwd ?? null,
    model: textOrNone(payload.modelName),
  });
};
