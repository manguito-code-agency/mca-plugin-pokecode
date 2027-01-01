import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdirSync, readFileSync, statSync, symlinkSync } from "node:fs";
import { dirname, join } from "node:path";
import { runHook } from "../lib/hook.mjs";
import {
  APP_MODELS,
  MODEL_FILE,
  SESSION,
  listing,
  plant,
  scratch,
  spawnScript,
} from "./helpers/scratch.mjs";

const PLAN = "/work/.agents/state/plans/alpha.md";
const EVENTS = [
  ["PreToolUse", { tool_name: "Agent", tool_input: { description: "x" } }],
  ["SubagentStart", { agent_id: "a1", agent_type: "planner" }],
  ["SubagentStop", { agent_id: "a1", agent_type: "planner" }],
  ["PostToolUse", { tool_name: "Write", tool_input: { file_path: PLAN } }],
  ["PostToolUse", { tool_name: "Bash", tool_input: { command: "pnpm test" } }],
  ["UserPromptSubmit", { prompt: "approved" }],
  ["TaskCreated", { task_id: "1", task_subject: "x" }],
  ["Stop", { last_assistant_message: "hi\nNext: x" }],
  ["SessionStart", { source: "startup" }],
  ["SessionEnd", { reason: "logout" }],
];

const fireAll = (box, env) =>
  EVENTS.map(([name, fields]) => box.event(name, fields, env)).join("");

test("the off switch writes and says nothing", () => {
  const box = scratch();
  box.plantUi({ open: true, page: "progress" });
  const before = listing(box.home);
  assert.equal(fireAll(box, { POKECODE_SKIP: "1" }), "");
  assert.deepEqual(listing(box.home), before);
});

test("an absent app leaves not even a folder", () => {
  const box = scratch({ app: false });
  assert.equal(fireAll(box), "");
  assert.deepEqual(listing(box.home), []);
});

const REAL_IDS = [
  "0b9f3c1e-7a52-4d8e-9c31-5f0a2b6d4e17",
  "00000000-0000-4000-8000-000000000001",
];
const UNSAFE_IDS = ["sess/1", "../sess-1", "sess.1", "s".repeat(101)];
const SESSIONS = [
  ...REAL_IDS.map((id) => [id, true]),
  ...UNSAFE_IDS.map((id) => [id, false]),
];

for (const [session_id, kept] of SESSIONS)
  test(`a session id of ${session_id.length} characters is ${kept ? "kept" : "ignored"}: ${session_id.slice(0, 12)}`, () => {
    const box = scratch();
    const before = listing(box.home);
    box.event("SessionStart", { source: "startup", session_id });
    assert.equal(listing(box.home).length > before.length, kept);
  });

const command = (value) => ({
  hooks: {
    PreToolUse: [{ hooks: [{ type: "command", command: value }] }],
  },
});
const OWN_HOOK = 'node "$CLAUDE_PROJECT_DIR/.claude/hooks/pokecode.mjs"';

const wirings = [
  [
    "the project folder variable",
    "proj/.claude/settings.json",
    command(OWN_HOOK),
    true,
  ],
  ["a moved user folder", "cfg/settings.json", command(OWN_HOOK), true, "cfg"],
  ["project settings", "ws/.claude/settings.json", command(OWN_HOOK), true],
  ["local settings", "ws/.claude/settings.local.json", command(OWN_HOOK), true],
  ["user settings", ".claude/settings.json", command(OWN_HOOK), true],
  [
    "exec form",
    "ws/.claude/settings.json",
    {
      hooks: {
        Stop: [{ hooks: [{ command: "node", args: ["/x/pokecode.mjs"] }] }],
      },
    },
    true,
  ],
  [
    "this plugin's own wiring",
    "ws/.claude/settings.json",
    command("node .agents/plugins/pokecode/bin/hook.mjs"),
    false,
  ],
  [
    "a lookalike",
    "ws/.claude/settings.json",
    command("node x/my-pokecode.mjs"),
    false,
  ],
  [
    "another name",
    "ws/.claude/settings.json",
    command("node pokecode.mjs.bak"),
    false,
  ],
  ["broken JSON", "ws/.claude/settings.json", "{nope", false],
  ["odd shapes", "ws/.claude/settings.json", { hooks: { Stop: 3 } }, false],
];

for (const [name, file, settings, silent, moved] of wirings)
  test(`two hooks: ${name}`, () => {
    const box = scratch();
    plant(join(box.home, file), settings);
    box.event(
      "Stop",
      { last_assistant_message: "hi" },
      {
        MCA_WORKSPACE: join(box.home, "ws"),
        CLAUDE_PROJECT_DIR: join(box.home, "proj"),
        CLAUDE_CONFIG_DIR: moved && join(box.home, moved),
      },
    );
    assert.equal(listing(box.agents).length, silent ? 0 : 1);
  });

const hostile = ["../../../../etc/x", "a/b", "..", "\u0000", "x".repeat(5000)];

for (const value of hostile)
  test(`hostile ids stay inside the state folder: ${value.slice(0, 12)}`, () => {
    const box = scratch();
    const fields = { session_id: value };
    box.event("SubagentStart", {
      ...fields,
      agent_id: value,
      agent_type: value,
      cwd: value,
    });
    box.event("SubagentStop", {
      ...fields,
      agent_id: value,
      agent_type: value,
      agent_transcript_path: value,
    });
    box.event("PostToolUse", {
      ...fields,
      tool_name: "TaskStop",
      tool_input: { task_id: value },
    });
    box.event("Stop", { ...fields, transcript_path: value });
    for (const name of listing(box.home))
      assert.match(name, /^(\.config|\.local)(\/|$)/);
    for (const name of listing(box.agents))
      assert.match(name, /^[A-Za-z0-9_-]*\.[a-z]+\.json$/);
  });

const bad = [null, {}, { session_id: 7 }, { session_id: "s" }];

for (const payload of bad)
  test(`a strange payload is ignored: ${JSON.stringify(payload)}`, () => {
    const box = scratch();
    assert.equal(runHook(box.context(), payload), "");
    assert.deepEqual(listing(box.state), []);
  });

const spawned = (box, payload, env = {}) =>
  spawnScript(box.home, "bin/hook.mjs", {
    input: typeof payload === "string" ? payload : JSON.stringify(payload),
    env: { HC_TERMINAL_ID: "t7", ...env },
  });

test("input that is not JSON, or too large, is silent", async () => {
  const box = scratch();
  assert.equal(spawned(box, "{nope").stdout, "");
  const { readPayload } = await import("../lib/host.mjs");
  const stream = [Buffer.from('{"a":1}')];
  assert.deepEqual(await readPayload(stream), { a: 1 });
  assert.equal(await readPayload(stream, 3), null);
});

test("the real script prints only the view line", () => {
  const box = scratch();
  box.plantUi({ open: true, page: "progress" });
  plant(join(box.mod, MODEL_FILE), APP_MODELS.claude);
  const result = spawned(box, {
    session_id: "s",
    hook_event_name: "UserPromptSubmit",
    prompt: "hi",
  });
  assert.deepEqual(JSON.parse(result.stdout), {
    hookSpecificOutput: {
      hookEventName: "UserPromptSubmit",
      additionalContext: "PokeCode Progress view: shown",
    },
  });
});

const linked = ["", "agents", "progress"];

for (const name of linked)
  test(`a linked state folder is left alone: ${name || "root"}`, () => {
    const box = scratch();
    const outside = join(box.home, "outside");
    mkdirSync(outside, { mode: 0o755 });
    const link = join(box.state, name);
    mkdirSync(dirname(link), { recursive: true });
    symlinkSync(outside, link);
    fireAll(box);
    assert.equal(statSync(outside).mode & 0o777, 0o755);
    assert.deepEqual(listing(outside), []);
  });

test("a planted temporary file link is not written through", () => {
  const box = scratch();
  const target = plant(join(box.home, "target"), "keep");
  const tmp = `${box.file("lead", "say")}.99.tmp`;
  mkdirSync(box.agents, { recursive: true });
  symlinkSync(target, tmp);
  runHook(
    { ...box.context(), pid: 99 },
    {
      session_id: SESSION,
      hook_event_name: "Stop",
      last_assistant_message: "hi",
    },
  );
  assert.equal(readFileSync(target, "utf8"), "keep");
  assert.equal(box.say().text, "hi");
});
