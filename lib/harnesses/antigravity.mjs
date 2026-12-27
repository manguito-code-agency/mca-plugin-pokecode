import { join } from "node:path";
import { safeId } from "../app.mjs";
import {
  assistantRecords,
  blocksOf,
  reportOf,
  transcriptRecords,
} from "../transcript.mjs";
import { capped, cappedText } from "./antigravity-caps.mjs";

const SEND_TOOL = "send_message";
const TYPED_SOURCE = "USER_EXPLICIT";
const REQUEST = /<USER_REQUEST>\n?([\s\S]*?)\n?<\/USER_REQUEST>/;
const LOG_NAMES = ["transcript.jsonl", "transcript_full.jsonl"];

const list = (value) => (Array.isArray(value) ? value : []);

const blocks = (record) => [
  ...(record.content ? [{ type: "text", text: capped(record.content) }] : []),
  ...list(record.tool_calls)
    .filter((call) => call?.name === SEND_TOOL)
    .map((call) => ({
      type: "tool_use",
      name: SEND_TOOL,
      input: { message: cappedText(call.args?.Message) },
    })),
];

const recordOf = (record) =>
  record?.type === "PLANNER_RESPONSE"
    ? {
        type: "assistant",
        timestamp: record.created_at,
        message: {
          role: "assistant",
          model: record.model,
          content: blocks(record),
        },
      }
    : record;

const closing = (ctx, payload) => {
  const records = transcriptRecords(ctx, payload.agent_transcript_path);
  const sent = assistantRecords(records)
    .flatMap(blocksOf)
    .findLast((block) => typeof block.input?.message === "string");
  return { records, report: sent?.input.message || reportOf(records) };
};

const isTyped = (record) =>
  record?.type === "USER_INPUT" &&
  (record.source ?? TYPED_SOURCE) === TYPED_SOURCE;

const requestOf = (content) => (REQUEST.exec(content)?.[1] ?? content).trim();

export const lastTurn = (records) => {
  const at = records.findLastIndex(isTyped);
  return at < 0
    ? null
    : {
        input: requestOf(String(records[at].content)),
        after: records.slice(at + 1),
      };
};

export const transcriptIn = (ctx, path, session) => {
  if (!safeId(session) || safeId(session) !== session) return null;
  const logs = join(
    ctx.home,
    ".gemini",
    "antigravity-cli",
    "brain",
    session,
    ".system_generated",
    "logs",
  );
  return LOG_NAMES.map((name) => join(logs, name)).includes(path) ? path : null;
};

export const ANTIGRAVITY = {
  id: "antigravity",
  writesTerminal: true,
  hookFiles: (ctx, roots) => [
    ...roots.map((root) => join(root, ".agents", "hooks.json")),
    join(ctx.home, ".gemini", "config", "hooks.json"),
  ],
  hooksOf: (settings) =>
    Object.values(settings ?? {})
      .flatMap((group) => Object.values(group ?? {}).flatMap(list))
      .flatMap((entry) => [entry, ...list(entry?.hooks)]),
  roleRoots: (ctx, chain) => chain,
  roleFile: (root, name) => join(root, ".agents", "agents", name, "agent.md"),
  record: recordOf,
  closing,
};
