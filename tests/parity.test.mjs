import { test } from "node:test";
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { mkdirSync, realpathSync, symlinkSync } from "node:fs";
import { join } from "node:path";
import { plant, scratch } from "./helpers/scratch.mjs";

const fingerprint = (id) =>
  `id-${createHash("sha256").update(id).digest("hex").slice(0, 12)}`;
const BOTH = { plan: "real", checklist: "real" };
const PLAN_ONLY = { plan: "real", checklist: null };

const LINKED = [
  [
    "a plan, then its checklist written through a link",
    "write real plan, write link checklist",
    BOTH,
  ],
  [
    "a plan, then read through a link",
    "write real plan, read link plan",
    PLAN_ONLY,
  ],
  [
    "a plan, then its checklist read through a link",
    "write real plan, read link checklist",
    BOTH,
  ],
  [
    "a plan written through a link, then read",
    "write link plan, read real plan",
    PLAN_ONLY,
  ],
  [
    "a checklist through a link, then its plan",
    "write link checklist, write real plan",
    BOTH,
  ],
];

const LENGTHS = [
  ["binds a long plan path", 1500, 1],
  ["ignores a plan path over the limit", 4200, 0],
];

const IDS = [
  ["a number", 7, "7"],
  ["a plain id", "a.b:c_d-1", "a.b:c_d-1"],
  ["a path", "a/b", fingerprint("a/b")],
  ["two words", "two words", fingerprint("two words")],
  ["a very long id", "x".repeat(81), fingerprint("x".repeat(81))],
];

const TODOS = [
  ...Array.from({ length: 10 }, () => ({ content: "  ", status: "pending" })),
  ...Array.from({ length: 60 }, (_, at) => ({
    content: `Task ${at}`,
    status: "pending",
  })),
];

const touched = (box, verb, path) =>
  box.event(verb === "write" ? "PostToolUse" : "PreToolUse", {
    tool_name: verb === "write" ? "Write" : "Read",
    tool_input: { file_path: path },
  });

const project = (box) => {
  const real = join(realpathSync(box.home), "proj");
  const link = `${real}-link`;
  mkdirSync(real, { recursive: true });
  symlinkSync(real, link);
  const files = {
    plan: ".claude/plans/alpha.md",
    checklist: ".claude/human-plan/alpha/CHECKLIST.md",
  };
  for (const file of Object.values(files)) plant(join(real, file), "x");
  return { real, link, files };
};

for (const [label, steps, expected] of LINKED)
  test(`keeps the real paths of ${label}`, () => {
    const box = scratch();
    const made = project(box);
    for (const step of steps.split(", ")) {
      const [verb, root, field] = step.split(" ");
      touched(box, verb, join(made[root], made.files[field]));
    }
    const [{ plan, checklist }, ...others] = box.pointer().topics;
    const whole = (field) =>
      expected[field] && join(made.real, made.files[field]);
    assert.deepEqual(
      [plan, checklist, others],
      [whole("plan"), whole("checklist"), []],
    );
  });

for (const [label, length, count] of LENGTHS)
  test(label, () => {
    const box = scratch();
    box.event("SessionStart", { source: "startup" });
    touched(box, "write", `/${"d/".repeat(length / 2)}.claude/plans/long.md`);
    assert.equal(box.pointer().topics.length, count);
  });

for (const [label, id, stored] of IDS)
  test(`stores ${label} as a task id`, () => {
    const box = scratch();
    box.event("TaskCreated", { task_id: id, task_subject: "x" });
    assert.equal(box.pointer().tasks[0].id, stored);
  });

test("drops blank to-dos before keeping fifty", () => {
  const box = scratch();
  box.post("TodoWrite", { todos: TODOS });
  const { tasks } = box.pointer();
  assert.deepEqual(
    [tasks.length, tasks[0].subject, tasks[0].id],
    [50, "Task 0", "todo-1"],
  );
});
