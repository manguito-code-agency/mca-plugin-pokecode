import { test } from "node:test";
import assert from "node:assert/strict";
import {
  existsSync,
  symlinkSync,
  mkdirSync,
  readFileSync,
  rmdirSync,
} from "node:fs";
import { join } from "node:path";
import { SESSION, listing, plant, scratch } from "./helpers/scratch.mjs";

const records = (box) =>
  [...listing(box.agents), ...listing(join(box.state, "pending"))].filter(
    (name) => !name.startsWith("."),
  );

const ended = () => {
  const box = scratch();
  box.begin();
  box.event("SessionEnd", { reason: "logout" });
  return box;
};

const LATE = {
  "a stop": (box) => box.finish("a1", { last_assistant_message: "Late" }),
  "a progress beat": (box) => box.tool("Read", { file_path: "/a/one.js" }),
  "a task stop": (box) => box.post("TaskStop", { task_id: "a1" }),
  "a lead reply": (box) => box.stop("Late"),
  "a launch result": (box) =>
    box.post(
      "Agent",
      { subagent_type: "planner", description: "x" },
      { tool_response: { agentId: "a1" } },
    ),
};

for (const [name, late] of Object.entries(LATE))
  test(`${name} after the session ended leaves no record`, () => {
    const box = ended();
    late(box);
    assert.deepEqual(records(box), []);
    assert.ok(existsSync(join(box.agents, `.${SESSION}.ended`)));
  });

test("a session that left no files leaves no mark", () => {
  const box = scratch();
  box.event("SessionEnd", { reason: "logout" });
  assert.equal(existsSync(join(box.agents, `.${SESSION}.ended`)), false);
});

const REVIVALS = {
  "a new launch": (box) => box.launch({ description: "x" }),
  "a new helper": (box) => box.begin("a2"),
  "a resume": (box) => box.event("SessionStart", { source: "resume" }),
  "a prompt": (box) => box.event("UserPromptSubmit", { prompt: "hi" }),
};

for (const [name, revive] of Object.entries(REVIVALS))
  test(`${name} lets an ended session record again`, () => {
    const box = ended();
    revive(box);
    box.stop("Back");
    assert.equal(box.say().text, "Back");
  });

const stopOrders = {
  "TaskStop, then SubagentStop": ["kill", "finish"],
  "SubagentStop, then TaskStop": ["finish", "kill"],
};

for (const [name, order] of Object.entries(stopOrders))
  test(`${name}: the helper stays stopped and fails once`, () => {
    const box = scratch();
    box.begin();
    const acts = {
      kill: () => box.post("TaskStop", { task_id: "a1" }),
      finish: () => box.finish("a1", { last_assistant_message: "bye" }),
    };
    for (const act of order) {
      box.clock.offset += 10;
      acts[act]();
    }
    assert.equal(box.done().stopped, true);
    assert.deepEqual(
      box.cues().map((cue) => cue.event),
      ["agentStart", "agentFail"],
    );
  });

const LAUNCH = { subagent_type: "planner", description: "Short" };
const result = (box, description = "A **better** name", id = "a1") =>
  box.post("Agent", LAUNCH, {
    tool_use_id: "toolu_1",
    tool_response: { agentId: id, description },
  });

test("a launch result renames a running helper and its first line", () => {
  const box = scratch();
  box.launch(LAUNCH);
  box.begin();
  result(box);
  assert.equal(box.start().description, "A better name");
  assert.equal(box.say("a1").text, "On it: A better name");
});

test("a launch result that lands first names the helper", () => {
  const box = scratch();
  box.launch(LAUNCH);
  result(box);
  assert.deepEqual(listing(join(box.state, "pending")), []);
  box.begin();
  assert.equal(box.start().description, "A better name");
});

test("a late launch result leaves a finished helper's line alone", () => {
  const box = scratch();
  box.begin();
  box.finish("a1", { last_assistant_message: "ok" });
  result(box);
  assert.equal(box.start().description, "A better name");
  assert.equal(listing(box.agents).includes(`${SESSION}__a1.say.json`), false);
});

const unusable = [
  ["no id", {}],
  ["an unsafe id", { agentId: "../a1" }],
];

for (const [name, tool_response] of unusable)
  test(`a launch result with ${name} names nothing`, () => {
    const box = scratch();
    box.post("Agent", LAUNCH, { tool_response });
    assert.deepEqual(records(box), []);
  });

const queued = [
  ["different descriptions", ["one", "two"], ""],
  ["the same description", ["one", "one"], "one"],
];

for (const [name, descriptions, expected] of queued)
  test(`two queued launches of one type with ${name}`, () => {
    const box = scratch();
    descriptions.forEach((description, at) =>
      box.launch(
        { subagent_type: "planner", description },
        { tool_use_id: `toolu_${at}` },
      ),
    );
    for (const id of ["a1", "a2"]) box.begin(id);
    assert.deepEqual(
      ["a1", "a2"].map((id) => box.start(id).description),
      [expected, expected],
    );
  });

const terminalFile = (box) => join(box.state, "terminals", "t7.json");

test("a lead event removes another harness's terminal record", () => {
  const box = scratch();
  plant(terminalFile(box), { harness: "other" });
  box.begin();
  assert.ok(existsSync(terminalFile(box)));
  box.stop("hi");
  assert.equal(existsSync(terminalFile(box)), false);
});

test("a terminal record that cannot be removed stops nothing else", () => {
  const box = scratch();
  mkdirSync(terminalFile(box), { recursive: true });
  box.stop("hi");
  assert.equal(box.say().text, "hi");
});

test("a linked terminals folder is left alone", () => {
  const box = scratch();
  const target = plant(join(box.home, "outside", "t7.json"), {});
  mkdirSync(box.state, { recursive: true });
  symlinkSync(join(box.home, "outside"), join(box.state, "terminals"));
  box.stop("hi");
  assert.ok(existsSync(target));
});

const STOPPED_WHEN = [
  ["while it runs", () => {}],
  ["after it reported", (box) => box.finish("a1")],
];

for (const [name, between] of STOPPED_WHEN)
  test(`a helper stopped ${name} is marked until it starts again`, () => {
    const box = scratch();
    box.begin("a1");
    between(box);
    assert.equal(existsSync(box.file("a1", "stop")), false);
    box.post("TaskStop", { task_id: "a1" });
    assert.deepEqual(JSON.parse(readFileSync(box.file("a1", "stop"))), {
      harness: "claude",
    });
    box.begin("a1");
    assert.equal(existsSync(box.file("a1", "stop")), false);
  });

for (const [name, between] of STOPPED_WHEN)
  test(`a stop mark that fails to write once is written on the next stop, ${name}`, () => {
    const box = scratch();
    box.begin("a1");
    between(box);
    const stop = () => box.post("TaskStop", { task_id: "a1" });
    const failures = () =>
      box.cues().filter((cue) => cue.event === "agentFail").length;
    mkdirSync(box.file("a1", "stop"));
    stop();
    assert.equal(failures(), 0);
    rmdirSync(box.file("a1", "stop"));
    stop();
    assert.equal(box.done().stopped, true);
    assert.equal(existsSync(box.file("a1", "stop")), true);
    assert.equal(failures(), 1);
  });
