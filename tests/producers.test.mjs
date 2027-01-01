import { test } from "node:test";
import assert from "node:assert/strict";
import { join } from "node:path";
import { OTHER, PLAN, topicsOf, write } from "./helpers/chat.mjs";
import { SESSION, plant, scratch } from "./helpers/scratch.mjs";

const HELPER = { agent_id: "a1", agent_type: "planner" };
const task = (box, name, fields = {}) =>
  box.event(name, { task_id: "9", task_subject: "Helper task", ...fields });
const post = (box, tool, input) => box.post(tool, input, HELPER);
const tasksOf = (box) =>
  box.pointer().tasks.map(({ subject, status }) => `${subject} ${status}`);

const HELPER_EVENTS = [
  ["makes a task", (box) => task(box, "TaskCreated", HELPER)],
  [
    "finishes a task",
    (box) => task(box, "TaskCompleted", { ...HELPER, task_id: "1" }),
  ],
  [
    "starts a task",
    (box) => post(box, "TaskUpdate", { taskId: "1", status: "in_progress" }),
  ],
  [
    "deletes a task",
    (box) => post(box, "TaskUpdate", { taskId: "1", status: "deleted" }),
  ],
  [
    "writes its own list",
    (box) =>
      post(box, "TodoWrite", {
        todos: [{ content: "Helper task", status: "pending" }],
      }),
  ],
];

for (const [name, event] of HELPER_EVENTS)
  test(`leaves the lead's list alone when a helper ${name}`, () => {
    const box = scratch();
    task(box, "TaskCreated", { task_id: "1", task_subject: "Lead task" });
    event(box);
    assert.deepEqual(tasksOf(box), ["Lead task pending"]);
  });

test("drops the damaged entries of a record and goes on", () => {
  const box = scratch();
  write(box, PLAN);
  plant(join(box.state, "progress", `${SESSION}.json`), {
    ...box.pointer(),
    topics: [null, 7, "x", {}],
    tasks: [null, 7, {}],
  });
  write(box, OTHER);
  task(box, "TaskCreated");
  assert.deepEqual(topicsOf(box), [["beta", "write"]]);
  assert.deepEqual(tasksOf(box), ["Helper task pending"]);
});
