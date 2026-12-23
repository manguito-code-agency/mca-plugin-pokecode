import { homedir } from "node:os";
import { basename, dirname, join } from "node:path";
import { safeId } from "./app.mjs";
import { readTail } from "./store.mjs";

const TAIL_BYTES = 512 * 1024;
const FLUSH_TRIES = 15;
const FLUSH_WAIT_MS = 150;
const FLUSH_BUDGET_MS = 2000;
const HANDBACK_TOOL = "SubagentHandback";

export const expandHome = (path, home = homedir()) =>
  path.replace(/^~(?=\/)/, () => home);

const jsonl = (ctx, path) =>
  typeof path === "string" && path.endsWith(".jsonl")
    ? expandHome(path, ctx.home)
    : "";

export const leadTranscript = (ctx, payload) =>
  typeof payload.transcript_path === "string" && payload.transcript_path
    ? expandHome(payload.transcript_path, ctx.home)
    : null;

export const transcriptOf = (ctx, payload) => {
  const own = jsonl(ctx, payload.agent_transcript_path);
  if (own) return own;
  const lead = jsonl(ctx, payload.transcript_path);
  if (!lead || !payload.agent_id) return "";
  return join(
    dirname(lead),
    basename(lead, ".jsonl"),
    "subagents",
    `agent-${safeId(payload.agent_id)}.jsonl`,
  );
};

export const transcriptRecords = (ctx, path, bytes = TAIL_BYTES) => {
  const records = [];
  try {
    for (const line of readTail(jsonl(ctx, path), bytes).split("\n")) {
      try {
        records.push(JSON.parse(line));
      } catch {
        continue;
      }
    }
  } catch {
    return records;
  }
  return ctx.harness.record ? records.map(ctx.harness.record) : records;
};

export const blocksOf = (record) =>
  Array.isArray(record?.message?.content) ? record.message.content : [];

export const assistantRecords = (records) =>
  records.filter(
    (record) =>
      record?.message?.role === "assistant" &&
      (record.type ?? "assistant") === "assistant",
  );

const handbackOf = (blocks) => {
  const handback = blocks.find(
    (block) => block?.type === "tool_use" && block.name === HANDBACK_TOOL,
  );
  return typeof handback?.input?.message === "string"
    ? handback.input.message
    : "";
};

export const textOf = (blocks) =>
  blocks
    .filter((block) => block?.type === "text" && block.text)
    .map((block) => block.text)
    .join("\n");

export const reportOf = (records) => {
  for (const record of assistantRecords(records).reverse()) {
    const blocks = blocksOf(record);
    const text = handbackOf(blocks) || textOf(blocks);
    if (text) return text;
  }
  return "";
};

const closingReportOf = (records) => {
  const blocks = blocksOf(assistantRecords(records).at(-1));
  const handback = handbackOf(blocks);
  if (handback) return handback;
  return blocks.some((block) => block?.type === "tool_use")
    ? ""
    : textOf(blocks);
};

export const awaitClosingReport = (ctx, path) => {
  const deadline = ctx.now() + FLUSH_BUDGET_MS;
  let records = [];
  for (let attempt = 0; attempt < FLUSH_TRIES; attempt++) {
    records = transcriptRecords(ctx, path);
    const report = closingReportOf(records);
    if (report) return { records, report };
    if (records.length === 0 || ctx.now() >= deadline) break;
    ctx.wait(FLUSH_WAIT_MS);
  }
  return { records, report: "" };
};

export const actualOf = (records) => {
  let model = "";
  let effort = "";
  for (const record of records) {
    if (record?.type === "api-request") {
      model = record.params?.model || model;
      effort = record.params?.output_config?.effort || effort;
    } else if (record?.message?.role === "assistant") {
      model = record.message.model || model;
    }
  }
  return { model, effort };
};
