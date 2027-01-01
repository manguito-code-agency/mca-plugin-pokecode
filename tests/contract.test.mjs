import { before, test } from "node:test";
import assert from "node:assert/strict";
import { join } from "node:path";
import { agy, conversation } from "./helpers/antigravity.mjs";
import {
  assistant,
  json,
  listing,
  root,
  scratch,
  spawnScript,
  text,
} from "./helpers/scratch.mjs";

const example = (kind) =>
  json(join(root, "tests", "fixtures", "contract", `${kind}.v2.json`));

const shapeOf = (value) => {
  if (value === null) return "null";
  if (Array.isArray(value)) return value.map(shapeOf).slice(0, 1);
  if (typeof value !== "object") return typeof value;
  return Object.fromEntries(
    Object.entries(value).map(([key, item]) => [key, shapeOf(item)]),
  );
};

const got = {};

before(() => {
  const box = scratch();
  const written = (folder, end) => {
    const dir = join(box.state, folder);
    const name = listing(dir).find((item) => item.endsWith(end));
    return name ? json(join(dir, name)) : null;
  };
  const step = (hook_event_name, fields, takes = {}) => {
    const payload = {
      session_id: "s1",
      cwd: "/work/demo",
      transcript_path: join(box.home, "lead.jsonl"),
      hook_event_name,
      ...fields,
    };
    const result = spawnScript(box.home, "bin/hook.mjs", {
      input: JSON.stringify(payload),
      env: { HC_TERMINAL_ID: "term-1" },
    });
    assert.equal(result.status, 0, result.stderr);
    for (const [kind, [folder, end]] of Object.entries(takes))
      got[kind] = written(folder, end);
  };
  const helper = (id) => ({ agent_id: id, agent_type: "planner" });
  const wrote = (file) => ({
    tool_name: "Write",
    tool_input: { file_path: `/work/demo/.claude/${file}` },
  });
  step(
    "SessionStart",
    { source: "compact" },
    { "progress-start": ["progress", "s1.json"] },
  );
  const log = box.transcript([
    {
      type: "api-request",
      params: { model: "m", output_config: { effort: "high" } },
    },
    assistant(text("Ready")),
  ]);
  const call = { tool_name: "Agent", tool_use_id: "c1" };
  const tool_input = { subagent_type: "planner", description: "Plan it" };
  step(
    "PreToolUse",
    { ...call, tool_input },
    {
      "lead-say": ["agents", "__lead.say.json"],
      pending: ["pending", ".json"],
    },
  );
  step("SubagentStart", helper("a1"), {
    say: ["agents", "a1.say.json"],
    cue: ["cues", ".json"],
  });
  step(
    "PreToolUse",
    {
      ...helper("a1"),
      tool_name: "Read",
      tool_input: { file_path: "/work/demo/example.js" },
    },
    { start: ["agents", "a1.start.json"] },
  );
  const tool_response = { agentId: "a1", description: "Plan it well" };
  step(
    "PostToolUse",
    { ...call, tool_input, tool_response },
    { named: ["agents", "a1.named.json"] },
  );
  step(
    "SubagentStop",
    {
      ...helper("a1"),
      agent_transcript_path: log,
      background_tasks: [{ id: "a1", description: "Plan it behind" }],
    },
    { done: ["agents", "a1.done.json"], desc: ["agents", "a1.desc.json"] },
  );
  step("SubagentStart", helper("a2"));
  step(
    "PostToolUse",
    { tool_name: "TaskStop", tool_input: { task_id: "a2" } },
    {
      "done-stopped": ["agents", "a2.done.json"],
      stop: ["agents", "a2.stop.json"],
    },
  );
  step("PostToolUse", wrote("plans/demo.md"));
  step("PostToolUse", wrote("human-plan/demo/CHECKLIST.md"));
  step("UserPromptSubmit", { prompt: "approved" });
  step("TaskCreated", { task_id: "1", task_subject: "Write the example" });
  step(
    "Stop",
    { last_assistant_message: "Done.\n\nNext: run it" },
    { progress: ["progress", "s1.json"] },
  );
});

const KINDS = [
  "start",
  "done",
  "done-stopped",
  "stop",
  "say",
  "lead-say",
  "named",
  "desc",
  "pending",
  "cue",
  "progress",
  "progress-start",
];

for (const kind of KINDS)
  test(`the ${kind} v1 example is the v2 one without harness`, () => {
    const { harness, ...plain } = example(kind);
    assert.equal(harness, "claude");
    assert.deepEqual(
      json(join(root, "tests", "fixtures", "contract", `${kind}.v1.json`)),
      plain,
    );
  });

for (const kind of KINDS)
  test(`the ${kind} record has the shape of the contract example`, () => {
    assert.equal(got[kind]?.harness, "claude");
    assert.deepEqual(shapeOf(got[kind]), shapeOf(example(kind)));
  });

const AGY_KINDS = [
  ["start", "agents", ".start.json"],
  ["done", "agents", ".done.json"],
  ["lead-say", "agents", "__lead.say.json"],
  ["named", "agents", ".named.json"],
  ["cue", "cues", ".json"],
  ["progress", "progress", ".json"],
  ["terminal", "terminals", ".json"],
];

const within = (value, model, path) => {
  if (value === null || model === undefined)
    return assert.notEqual(model, undefined, path);
  assert.equal(typeof value, typeof model, path);
  if (typeof value !== "object") return;
  for (const [key, item] of Object.entries(value))
    within(
      item,
      Array.isArray(value) ? model[0] : model[key],
      `${path}.${key}`,
    );
};

for (const [kind, folder, end] of AGY_KINDS)
  test(`the Antigravity ${kind} record fits the contract example`, () => {
    const box = agy();
    box.transcript("P5r.lead", conversation(8));
    box.transcript("P5r.helper", conversation(9));
    box.replay("P5r");
    box.send(
      box.call(
        "PostToolUse",
        {
          toolCall: {
            name: "write_to_file",
            args: { TargetFile: "/work/demo/.claude/plans/demo.md" },
          },
        },
        conversation(8),
      ),
    );
    const record = box.record(folder, end);
    assert.equal(record?.harness, "antigravity");
    const extra = kind === "named" ? { type: "" } : {};
    within(
      record,
      { ...example(kind), ...extra, harness: record.harness },
      kind,
    );
  });
