import { test } from "node:test";
import assert from "node:assert/strict";
import { appendFileSync, statSync } from "node:fs";
import { join } from "node:path";
import { runHook } from "../lib/hook.mjs";
import {
  SESSION,
  assistant,
  json,
  listing,
  plant,
  scratch,
  text,
} from "./helpers/scratch.mjs";

const replies = [
  ["plain text", "All done here", "All done here"],
  ["markdown", "**Ready**\n## Gate\n- one", "Ready Gate one"],
  ["code fences", "Fixed\n```js\nconst a = 1;\n```\nNext: t", "Fixed Next: t"],
  ["links", "See [the plan](https://example.com/x) now", "See the plan now"],
  ["tables", "| a | b |\n|---|---|\n| 1 | 2 |", "a b 1 2"],
  ["long word", "x".repeat(500), `${"x".repeat(239)}…`],
  ["an assignment", "run FOO=bar now", "run FOO=[redacted] now"],
  ["a secret name", "set api_key=abc go", "set api_key=[redacted] go"],
  ["quotes", 'PASSWORD="two words" next', "PASSWORD=[redacted] next"],
  ["a plain assignment", "exit=0 and x=1", "exit=0 and x=1"],
  ["a token", "use Zx9Qw8Er7Ty6Ui5Op4As3Df2Gh1 now", "use [redacted] now"],
  ["a digest", `sha ${"ab12".repeat(10)} ok`, "sha [redacted] ok"],
  ["a uuid", "id 123e4567-e89b-12d3-a456-426614174000", "id [redacted]"],
  ["a short token", "id Ab1Cd2Ef3", "id Ab1Cd2Ef3"],
  ["a colon", "password: hunter2-Prod!", "password: [redacted]"],
  ["JSON", '{"token":"abc.def"}', '{"token":[redacted]}'],
  ["spaces", "TOKEN = x1", "TOKEN = [redacted]"],
  ["bearer", "sent Bearer abc123.def456xyz0", "sent Bearer [redacted]"],
  [
    "a header",
    "Authorization: Bearer abc123def456ghi789",
    "Authorization: [redacted]",
  ],
  [
    "an address",
    "use postgres://bob:pa55@example.com/x",
    "use postgres://[redacted]@example.com/x",
  ],
  [
    "a query after a name",
    "url=http://h/?token=abc",
    "url=http://h/?token=[redacted]",
  ],
  ["a second name", "note: password: abc", "note: password: [redacted]"],
  ["a flag", "run --password hunter2 now", "run --password [redacted] now"],
  ["a joined flag", "run --token=abc now", "run --token=[redacted] now"],
  ["a key id", `id AKIA${"EXAMPLE2".repeat(2)} ok`, "id [redacted] ok"],
  [
    "an AWS secret",
    "got wJalrXUtnFEMI/K7MDENG/bPxRfiCYEXAMPLEKE1 ok",
    "got [redacted] ok",
  ],
  ["a low token", `id ${"ab1".repeat(9)} ok`, "id [redacted] ok"],
  ["a base32 code", "code JBSWY3DPEHPK3PXP ok", "code [redacted] ok"],
  ["a long word only", "a".repeat(30), "a".repeat(30)],
];

for (const [name, message, expected] of replies)
  test(`lead reply: ${name}`, () => {
    const box = scratch();
    box.stop(message, { cwd: "/work", transcript_path: "~/t.jsonl" });
    const line = box.say();
    assert.deepEqual(
      [line.text, line.kind, line.terminal, line.cwd, line.transcript],
      [expected, "reply", "t7", "/work", join(box.home, "t.jsonl")],
    );
  });

const quiet = [
  ["an empty message", { last_assistant_message: " \n " }],
  ["no message", {}],
  ["only a code fence", { last_assistant_message: "```\nx\n```" }],
  ["a subagent", { last_assistant_message: "hi", agent_id: "a1" }],
];

for (const [name, fields] of quiet)
  test(`no lead line for ${name}`, () => {
    const box = scratch();
    box.event("Stop", fields);
    assert.deepEqual(listing(box.agents), []);
  });

test("a missing message is read from the transcript", () => {
  const box = scratch();
  const path = box.transcript([
    assistant(text("older")),
    assistant(text("**Newest** words"), { type: "tool_use", name: "Bash" }),
  ]);
  box.event("Stop", { transcript_path: path });
  assert.equal(box.say().text, "Newest words");
});

const ids = [
  [
    "the lead id",
    { AGENT_SANDBOX_LEAD: "chat:c1", HC_TERMINAL_ID: "t9" },
    "chat:c1",
  ],
  ["the terminal id", { HC_TERMINAL_ID: "t9" }, "t9"],
  ["neither", { HC_TERMINAL_ID: undefined }, null],
];

for (const [name, env, expected] of ids)
  test(`records ${name}`, () => {
    const box = scratch({ env });
    box.begin();
    assert.equal(box.start().terminal, expected);
    assert.equal(box.say("a1").terminal, expected);
  });

test("a launch queues the description and the helper claims it", () => {
  const box = scratch();
  box.launch({ subagent_type: "planner", description: "Deploy TOKEN=abc" });
  assert.deepEqual(
    [box.say().kind, box.say().type, box.say().text],
    ["launch", "planner", "Deploy TOKEN=[redacted]"],
  );
  assert.equal(listing(join(box.state, "pending")).length, 1);
  box.begin();
  assert.equal(box.start().description, "Deploy TOKEN=[redacted]");
  assert.equal(box.say("a1").text, "On it: Deploy TOKEN=[redacted]");
  assert.deepEqual(listing(join(box.state, "pending")), []);
});

test("a stale or foreign launch is not claimed", () => {
  const box = scratch();
  box.launch({ subagent_type: "other", description: "x" });
  box.launch({ subagent_type: "planner", description: "y" });
  box.clock.offset = 31_000;
  box.begin();
  assert.equal(box.start().description, "");
  assert.equal(box.say("a1").text, "On it!");
});

const roles = [
  ["from the workspace", "model: opus\neffort: high # why", "opus", "high"],
  ["quoted", 'model: "sonnet"', "sonnet", "inherit"],
  ["no frontmatter keys", "name: planner", "inherit", "inherit"],
];

for (const [name, front, model, effort] of roles)
  test(`configured model: ${name}`, () => {
    const box = scratch();
    const cwd = join(box.home, "ws", "sub");
    plant(
      join(box.home, "ws", ".claude", "agents", "planner.md"),
      `---\n${front}\n---\nbody`,
    );
    box.begin("a1", { cwd });
    assert.deepEqual([box.start().model, box.start().effort], [model, effort]);
  });

test("a finished helper records output, model and effort", () => {
  const box = scratch();
  box.begin();
  const path = box.transcript([
    { type: "api-request", params: { output_config: { effort: "low" } } },
    {
      ...assistant(text("Built it\nGate: `x → pass`")),
      message: {
        role: "assistant",
        model: "m-1",
        content: [text("Built it\nGate: `x → pass`")],
      },
    },
  ]);
  box.finish("a1", {
    agent_transcript_path: path,
    background_tasks: [{ id: "a1", description: "Build the thing" }],
  });
  const done = box.done();
  assert.deepEqual(
    [done.description, done.model, done.effort, done.output],
    ["Build the thing", "m-1", "low", "Built it\nGate: x → pass"],
  );
  assert.equal(listing(box.agents).includes(`${SESSION}__a1.say.json`), false);
  assert.deepEqual(
    box.cues().map((cue) => [cue.v, cue.event, cue.agent]),
    [
      [1, "agentStart", "a1"],
      [1, "gatePass", "a1"],
    ],
  );
});

const unfinished = () => assistant({ type: "tool_use", name: "Bash" });

const slowClocks = [
  ["a steady clock", 0, 2150],
  ["a clock that jumps", 500, 750],
];

for (const [name, extra, waited] of slowClocks)
  test(`the closing report wait is bounded on ${name}`, () => {
    const box = scratch();
    box.begin();
    const path = box.transcript([unfinished()]);
    const context = {
      ...box.context(),
      wait: (ms) => {
        box.waits.push(ms);
        box.clock.offset += ms + extra;
      },
    };
    runHook(context, {
      session_id: SESSION,
      hook_event_name: "SubagentStop",
      agent_id: "a1",
      agent_type: "planner",
      agent_transcript_path: path,
    });
    const total = box.waits.reduce((sum, ms) => sum + ms, 0);
    assert.ok(total > 0 && total <= waited, `waited ${total}`);
  });

test("a report that appears on a later try is used", () => {
  const box = scratch();
  box.begin();
  const path = box.transcript([unfinished()]);
  const context = {
    ...box.context(),
    wait: () =>
      appendFileSync(path, `\n${JSON.stringify(assistant(text("Late")))}`),
  };
  runHook(context, {
    session_id: SESSION,
    hook_event_name: "SubagentStop",
    agent_id: "a1",
    agent_type: "planner",
    agent_transcript_path: path,
  });
  assert.equal(box.done().output, "Late");
});

const waves = [
  ["two that overlap", ["a1", "a2"], "allDone"],
  ["one alone", ["a1"], "agentDone"],
];

for (const [name, helpers, expected] of waves)
  test(`the last helper of ${name} cues ${expected}`, () => {
    const box = scratch();
    for (const id of helpers) {
      box.begin(id);
      box.clock.offset += 10;
    }
    for (const id of helpers) {
      box.clock.offset += 10;
      box.finish(id, { last_assistant_message: "ok" });
    }
    assert.equal(box.cues().at(-1).event, expected);
  });

const silentHelpers = [
  ["a helper that still beats", 9 * 60_000, "agentDone"],
  ["a helper silent for over 10 minutes", 11 * 60_000, "allDone"],
];

for (const [name, silence, expected] of silentHelpers)
  test(`a wave with ${name} cues ${expected}`, () => {
    const box = scratch();
    for (const id of ["a1", "a2", "a3"]) box.begin(id);
    plant(box.file("a3", "start"), {
      ...box.start("a3"),
      started: Date.now() - silence,
    });
    for (const id of ["a1", "a2"])
      box.finish(id, { last_assistant_message: "ok" });
    assert.equal(box.cues().at(-1).event, expected);
  });

const beats = [
  ["before a minute", 59_000, false],
  ["after a minute", 61_000, true],
];

for (const [name, later, beaten] of beats)
  test(`a helper's beat ${name}`, () => {
    const box = scratch();
    box.begin();
    box.tool("Grep", { pattern: "x" });
    const first = box.start().beat;
    box.clock.offset = later;
    box.tool("Grep", { pattern: "x" });
    assert.equal(box.start().beat !== first, beaten);
  });

test("a model name from a repo file is kept readable", () => {
  const box = scratch();
  const cwd = join(box.home, "ws");
  plant(
    join(cwd, ".claude", "agents", "planner.md"),
    "---\nmodel: claude-sonnet-4-5-20250929\n---\n",
  );
  box.begin("a1", { cwd });
  assert.equal(box.start().model, "claude-sonnet-4-5-20250929");
});

test("a stopped task is ended once and cues a failure", () => {
  const box = scratch();
  box.begin();
  box.post("TaskStop", { task_id: "a1" });
  assert.equal(box.done().stopped, true);
  assert.equal(listing(box.agents).includes(`${SESSION}__a1.say.json`), false);
  const before = box.cues().length;
  box.post("TaskStop", { task_id: "a1" });
  assert.equal(box.cues().length, before);
  assert.equal(box.cues().at(-1).event, "agentFail");
});

test("session end removes only its own files and cues it", () => {
  const box = scratch();
  box.begin();
  box.run({
    hook_event_name: "SubagentStart",
    session_id: "other",
    agent_id: "b1",
    agent_type: "planner",
  });
  box.event("SessionEnd", { reason: "logout" });
  assert.deepEqual(listing(box.agents), [
    `.${SESSION}.ended`,
    "other__b1.say.json",
    "other__b1.start.json",
  ]);
  assert.equal(box.cues().at(-1).event, "sessionEnd");
});

test("touched files are recorded by name only", () => {
  const box = scratch();
  box.begin();
  box.tool("Edit", { file_path: "/private/place/one.js" });
  assert.deepEqual(
    [box.start().touch.op, box.start().touch.file],
    ["edit", "one.js"],
  );
});

test("state folders are 0700 and files 0600", () => {
  const box = scratch();
  box.launch({ subagent_type: "planner", description: "x" });
  box.begin();
  box.finish("a1", { last_assistant_message: "done" });
  box.post("Write", { file_path: "/w/.agents/state/plans/a.md" });
  const mode = (path) => statSync(path).mode & 0o777;
  for (const name of ["", "agents", "pending", "progress", "cues"])
    assert.equal(mode(join(box.state, name)), 0o700, name);
  for (const name of listing(box.state)) {
    const stat = statSync(join(box.state, name));
    if (stat.isFile()) assert.equal(mode(join(box.state, name)), 0o600, name);
  }
  assert.equal(json(box.file("a1", "done")).type, "planner");
});
