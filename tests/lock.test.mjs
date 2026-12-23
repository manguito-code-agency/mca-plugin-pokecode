import { test } from "node:test";
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import {
  existsSync,
  lstatSync,
  mkdirSync,
  rmSync,
  symlinkSync,
  utimesSync,
} from "node:fs";
import { dirname, join } from "node:path";
import { runHook } from "../lib/hook.mjs";
import { SESSION, json, plant, root, scratch } from "./helpers/scratch.mjs";

const WRITERS = [
  ["a beat", "agents", (box) => box.file("a1", "start")],
  [
    "a task",
    "progress",
    (box) => join(box.state, "progress", `${SESSION}.json`),
  ],
];

const EVENTS = {
  agents: {
    hook_event_name: "PreToolUse",
    agent_id: "a1",
    agent_type: "planner",
    tool_name: "Read",
    tool_input: { file_path: "/a/one.js" },
  },
  progress: {
    hook_event_name: "TaskCreated",
    task_id: "2",
    task_subject: "mine",
  },
};

for (const [name, kind, fileOf] of WRITERS)
  test(`${name} waits for PokeCode's lock and keeps the newer record`, () => {
    const box = scratch();
    box.begin();
    box.event("TaskCreated", { task_id: "1", task_subject: "first" });
    const path = fileOf(box);
    const lock = plant(join(box.state, kind, `.${SESSION}.lock`), "1");
    let waited = 0;
    const context = {
      ...box.context(),
      wait: () => {
        if (waited++) return;
        plant(path, { ...json(path), newer: true });
        rmSync(lock);
      },
    };
    runHook(context, { session_id: SESSION, ...EVENTS[kind] });
    assert.ok(waited > 0);
    assert.equal(json(path).newer, true);
    assert.equal(existsSync(lock), false);
  });

test("a stale lock is broken", () => {
  const box = scratch();
  const lock = plant(join(box.state, "progress", `.${SESSION}.lock`), "1");
  const old = new Date(Date.now() - 60_000);
  utimesSync(lock, old, old);
  box.event("TaskCreated", { task_id: "1", task_subject: "x" });
  assert.equal(box.pointer().tasks.length, 1);
  assert.equal(box.waits.length, 0);
  assert.equal(existsSync(lock), false);
});

test("a lock that is a dangling link is broken when old", () => {
  const box = scratch();
  const lock = join(box.state, "progress", `.${SESSION}.lock`);
  mkdirSync(dirname(lock), { recursive: true });
  symlinkSync(join(box.home, "nowhere"), lock);
  box.clock.offset = 60_000;
  box.event("TaskCreated", { task_id: "1", task_subject: "x" });
  assert.equal(box.waits.length, 0);
  assert.equal(lstatSync(lock, { throwIfNoEntry: false }), undefined);
});

const create = (box, id) =>
  new Promise((done) => {
    const child = spawn(process.execPath, [join(root, "bin/hook.mjs")], {
      env: { HOME: box.home, HC_TERMINAL_ID: "t7" },
      stdio: ["pipe", "ignore", "ignore"],
    });
    child.on("close", done);
    child.stdin.end(
      JSON.stringify({
        session_id: SESSION,
        hook_event_name: "TaskCreated",
        task_id: String(id),
        task_subject: "x",
      }),
    );
  });

test("parallel events lose nothing", async () => {
  const box = scratch();
  await Promise.all(Array.from({ length: 24 }, (_, id) => create(box, id)));
  assert.equal(box.pointer().tasks.length, 24);
});
