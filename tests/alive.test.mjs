import { test } from "node:test";
import assert from "node:assert/strict";
import { PLAN, read, topicsOf, write } from "./helpers/chat.mjs";
import { scratch } from "./helpers/scratch.mjs";

for (const source of ["startup", "resume", "clear", "compact", "fork"])
  test(`a session start (${source}) writes a record with no topic`, () => {
    const box = scratch();
    box.event("SessionStart", { source, cwd: "/w" });
    const pointer = box.pointer();
    assert.deepEqual(
      [pointer.v, pointer.cwd, pointer.terminal, pointer.topics, pointer.tasks],
      [1, "/w", "t7", [], []],
    );
    assert.equal(typeof pointer.seen, "number");
  });

const START_AGAIN = [
  ["clear", []],
  ["resume", [["alpha", "write"]]],
  ["compact", [["alpha", "write"]]],
];

for (const [source, topics] of START_AGAIN)
  test(`a ${source} of the same chat keeps ${topics.length} topics`, () => {
    const box = scratch();
    write(box, PLAN);
    box.event("SessionStart", { source });
    assert.deepEqual(topicsOf(box), topics);
  });

const AT_ONCE = [
  ["SessionStart", { source: "resume" }],
  ["UserPromptSubmit", { prompt: "hi" }],
  ["Stop", {}],
  ["StopFailure", {}],
];

for (const [name, fields] of AT_ONCE)
  test(`${name} refreshes seen at once`, () => {
    const box = scratch();
    box.event("SessionStart", { source: "startup" });
    const { seen } = box.pointer();
    box.clock.offset = 5000;
    box.event(name, fields);
    assert.ok(box.pointer().seen >= seen + 5000);
  });

const DURING = {
  "a tool start": (box) => read(box, "/w/a.js"),
  "a tool result": (box) => box.post("Edit", { file_path: "/w/a.js" }),
  "a failed command": (box) =>
    box.event("PostToolUseFailure", { tool_name: "Bash", tool_input: {} }),
  "a helper's tool": (box) => box.tool("Read", { file_path: "/w/a.js" }),
};

for (const [name, act] of Object.entries(DURING))
  test(`${name} refreshes seen at most once a minute`, () => {
    const box = scratch();
    box.event("SessionStart", { source: "startup" });
    const { seen } = box.pointer();
    box.clock.offset = 30_000;
    act(box);
    assert.equal(box.pointer().seen, seen);
    box.clock.offset = 61_000;
    act(box);
    assert.ok(box.pointer().seen >= seen + 61_000);
  });

test("a helper's sign of life keeps the chat's folder", () => {
  const box = scratch();
  box.event("SessionStart", { source: "startup", cwd: "/w" });
  box.clock.offset = 61_000;
  box.tool("Read", { file_path: "/w/a.js" }, "a1", { cwd: "/w/child" });
  assert.equal(box.pointer().cwd, "/w");
});

test("a record started by a helper takes no folder from it", () => {
  const box = scratch();
  box.tool("Read", { file_path: "/w/a.js" }, "a1", { cwd: "/w/child" });
  assert.equal(box.pointer().cwd, null);
});

test("a helper's clear keeps the chat's record", () => {
  const box = scratch();
  write(box, PLAN);
  box.event("SessionStart", { source: "clear", agent_id: "a1" });
  assert.deepEqual(topicsOf(box), [["alpha", "write"]]);
});
