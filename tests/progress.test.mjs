import { test } from "node:test";
import assert from "node:assert/strict";
import { utimesSync } from "node:fs";
import { join } from "node:path";
import {
  APP_MODELS,
  MODEL_FILE,
  listing,
  plant,
  scratch,
} from "./helpers/scratch.mjs";

const PLAN = "/work/.agents/state/plans/alpha.md";
const CHECKLIST = "/work/.agents/state/human-plan/alpha/CHECKLIST.md";

const binds = [
  ["a checklist write", "Write", CHECKLIST, "checklist"],
  ["a checklist edit", "Edit", CHECKLIST, "checklist"],
  ["a plan write", "Write", PLAN, "plan"],
  ["a .claude plan", "Write", "/work/.claude/plans/alpha.md", "plan"],
  [
    "a .claude checklist",
    "MultiEdit",
    "/work/.claude/human-plan/alpha/CHECKLIST.md",
    "checklist",
  ],
];

for (const [name, tool, path, field] of binds)
  test(`binds ${name}`, () => {
    const box = scratch();
    box.post(tool, { file_path: path }, { cwd: "/work" });
    const pointer = box.pointer();
    assert.deepEqual(
      [pointer.v, pointer.terminal, pointer.cwd, pointer.topics[0].topic],
      [1, "t7", "/work", "alpha"],
    );
    assert.equal(pointer.topics[0][field], path);
  });

const ignored = [
  ["the template", "/work/.agents/state/plans/TEMPLATE.md"],
  ["a reference plan", "/work/.agents/state/plans/reference/a.md"],
  ["another page", "/work/.agents/state/human-plan/alpha/README.md"],
  ["a source file", "/work/src/app.ts"],
  ["a relative path", ".agents/state/plans/alpha.md"],
  ["an overlong path", `/${"a".repeat(2000)}/.agents/state/plans/x.md`],
  ["traversal", "/work/.agents/state/plans/../../x.md"],
];

for (const [name, path] of ignored)
  test(`does not bind ${name}`, () => {
    const box = scratch();
    box.post("Write", { file_path: path });
    assert.deepEqual(listing(box.state), []);
  });

test("the lead's read binds, a helper's read does not", () => {
  const box = scratch();
  box.begin();
  box.tool("Read", { file_path: PLAN });
  assert.equal(box.hasPointer(), false);
  box.event("PreToolUse", {
    tool_name: "Read",
    tool_input: { file_path: PLAN },
  });
  assert.equal(box.pointer().topics[0].plan, PLAN);
});

test("plan and checklist pair up; five topics are kept, latest first", () => {
  const box = scratch();
  for (const path of [PLAN, CHECKLIST]) box.post("Write", { file_path: path });
  assert.equal(box.pointer().topics.length, 1);
  for (const name of ["b", "c", "d", "e", "f"])
    box.post("Write", { file_path: `/work/.agents/state/plans/${name}.md` });
  assert.deepEqual(
    box.pointer().topics.map((entry) => entry.topic),
    ["f", "e", "d", "c", "b"],
  );
});

test("old pointers of other sessions are removed", () => {
  const box = scratch();
  box.post("Write", { file_path: PLAN }, { session_id: "old" });
  const aged = new Date(Date.now() - 8 * 24 * 60 * 60 * 1000);
  utimesSync(join(box.state, "progress", "old.json"), aged, aged);
  box.post("Write", { file_path: PLAN });
  assert.deepEqual([box.hasPointer("old"), box.hasPointer()], [false, true]);
});

const planModes = [
  ["a home plan", "~/.claude/plans/quiet-fox.md", "quiet-fox"],
  ["a plan elsewhere", "/work/.claude/plans/alpha.md", null],
  ["not markdown", "~/.claude/plans/x.txt", null],
  ["nothing", undefined, null],
];

for (const [name, filePath, topic] of planModes)
  test(`plan mode: ${name}`, () => {
    const box = scratch();
    box.post("ExitPlanMode", {}, { tool_response: { filePath } });
    assert.equal(box.hasPointer(), topic !== null);
    if (topic === null) return;
    assert.deepEqual(
      [box.pointer().topics[0].topic, box.pointer().approved.via],
      [topic, "plan-mode"],
    );
  });

const approvals = [
  ["approved", "chat"],
  ["ok go", "chat"],
  ['<pasted_content id="1">\napproved\n</pasted_content>', "chat"],
  ["not approved", null],
  ["gone", null],
  ["", null],
];

for (const [prompt, via] of approvals)
  test(`approval ${JSON.stringify(prompt)}`, () => {
    const box = scratch();
    box.post("Write", { file_path: PLAN });
    box.event("UserPromptSubmit", { prompt: `${prompt}` });
    assert.equal(box.pointer().approved?.via ?? null, via);
    assert.equal(JSON.stringify(box.pointer()).includes("pasted"), false);
  });

const tasksOf = (box) =>
  box.pointer().tasks.map(({ id, subject, status }) => [id, subject, status]);

const updates = [
  ["in_progress", [["7", "Wire it", "running"]]],
  ["completed", [["7", "Wire it", "done"]]],
  ["weird", [["7", "Wire it", "pending"]]],
  ["deleted", []],
];

for (const [status, expected] of updates)
  test(`TaskUpdate ${status}`, () => {
    const box = scratch();
    box.event("TaskCreated", { task_id: "7", task_subject: "Wire it" });
    box.post("TaskUpdate", { taskId: "7", status });
    assert.deepEqual(tasksOf(box), expected);
  });

test("TaskCompleted keeps the subject and subjects are redacted", () => {
  const box = scratch();
  box.event("TaskCreated", { task_id: "1", task_subject: "API_KEY=abc123" });
  box.event("TaskCompleted", { task_id: "1" });
  assert.deepEqual(tasksOf(box), [["1", "API_KEY=[redacted]", "done"]]);
});

const early = [
  ["keeps an early status", ["completed"], "done"],
  ["keeps the last early status", ["completed", "in_progress"], "running"],
  ["takes a return to pending", ["completed", "pending"], "pending"],
  ["ignores an early pending", ["pending"], "pending"],
];

for (const [name, statuses, expected] of early)
  test(`TaskUpdate before TaskCreated ${name}`, () => {
    const box = scratch();
    for (const status of statuses)
      box.post("TaskUpdate", { taskId: "7", status });
    box.event("TaskCreated", { task_id: "7", task_subject: "Wire it" });
    assert.deepEqual(tasksOf(box), [["7", "Wire it", expected]]);
  });

for (const late of ["TaskCreated", "TaskCompleted"])
  test(`a task deleted before ${late} stays gone`, () => {
    const box = scratch();
    box.post("TaskUpdate", { taskId: "7", status: "deleted" });
    box.event(late, { task_id: "7", task_subject: "Wire it" });
    assert.deepEqual(tasksOf(box), []);
  });

test("a late TaskCreated keeps the status already shown", () => {
  const box = scratch();
  box.post("TaskUpdate", { taskId: "7", status: "completed", subject: "Done" });
  box.event("TaskCreated", { task_id: "7", task_subject: "Done" });
  assert.deepEqual(tasksOf(box), [["7", "Done", "done"]]);
});

test("TodoWrite replaces the list, capped at 50", () => {
  const box = scratch();
  const todos = Array.from({ length: 60 }, (_, index) => ({
    content: `Task ${index}`,
    status: index === 0 ? "completed" : "mystery",
  }));
  box.post("TodoWrite", { todos });
  assert.equal(box.pointer().tasks.length, 50);
  assert.deepEqual(tasksOf(box)[0], ["todo-1", "Task 0", "done"]);
  box.post("TodoWrite", { todos: "text" });
  assert.equal(box.pointer().tasks.length, 50);
});

const nexts = [
  ["plain", "Done.\nNext: test it", "test it"],
  ["last of several", "Next: a\nNext: b", "b"],
  ["bold", "**Next:** answer", "answer"],
  ["redacted", "Next: export TOKEN=abc", "export TOKEN=[redacted]"],
  ["none", "all good", null],
];

for (const [name, message, expected] of nexts)
  test(`next line: ${name}`, () => {
    const box = scratch();
    box.post("Write", { file_path: PLAN });
    box.stop(message);
    assert.equal(box.pointer().next, expected);
  });

const PAGE = { open: true, page: "progress" };
const mca = (box) => ({ MCA_WORKSPACE: join(box.home, "ws") });
const bare = () => ({});

const views = [
  ["open, app reads .agents", PAGE, "both", mca, "shown"],
  ["open, app reads only .claude", PAGE, "claude", mca, "hidden"],
  ["open, only a comment names it", PAGE, "comment", mca, "hidden"],
  ["open, no app reader file", PAGE, undefined, mca, "hidden"],
  ["open, .claude workspace", PAGE, "claude", bare, "shown"],
  ["open, today's app, .claude workspace", PAGE, "today", bare, "shown"],
  ["open, today's app, kit workspace", PAGE, "today", mca, "shown"],
  ["on Chat", { open: true, page: "chat" }, "both", mca, "hidden"],
  ["closed", { open: false, page: "progress" }, "both", mca, "hidden"],
  ["unreadable", "{nope", "both", mca, null],
  ["absent", undefined, "both", mca, null],
];

for (const [name, ui, model, env, expected] of views)
  test(`view line: ${name}`, () => {
    const box = scratch();
    if (ui !== undefined) box.plantUi(ui);
    if (model) plant(join(box.mod, MODEL_FILE), APP_MODELS[model]);
    const output = box.event("UserPromptSubmit", { prompt: "hi" }, env(box));
    const line = output
      ? JSON.parse(output).hookSpecificOutput.additionalContext
      : null;
    assert.equal(line, expected && `PokeCode Progress view: ${expected}`);
  });

const roots = [
  ["its .agents/state folder", ".agents/state/x", "hidden"],
  ["no .agents folder", "src/x", "shown"],
  ["only a kit.json", ".agents/kit.json", "hidden"],
];

for (const [name, file, expected] of roots)
  test(`a workspace found by the payload folder with ${name}`, () => {
    const box = scratch();
    const cwd = join(box.home, "ws");
    plant(join(cwd, file), "x");
    box.plantUi(PAGE);
    plant(join(box.mod, MODEL_FILE), APP_MODELS.claude);
    const output = box.event("UserPromptSubmit", { prompt: "hi", cwd });
    assert.match(output, new RegExp(`view: ${expected}`));
  });

test("a child repo of a kit workspace counts as the kit case", () => {
  const box = scratch();
  const ws = join(box.home, "ws");
  plant(join(ws, ".agents", "kit.json"), {});
  box.plantUi(PAGE);
  plant(join(box.mod, MODEL_FILE), APP_MODELS.claude);
  const cwd = join(ws, "child", "src");
  const output = box.event("UserPromptSubmit", { prompt: "hi", cwd });
  assert.match(output, /view: hidden/);
});

test("no view line outside PokeCode, and the app home can move", () => {
  const outside = scratch({ env: { HC_TERMINAL_ID: undefined } });
  outside.plantUi({ open: true, page: "progress" });
  assert.equal(outside.event("UserPromptSubmit", { prompt: "hi" }), "");
  const moved = scratch({ app: false });
  const elsewhere = join(moved.home, "other");
  const env = { HERDR_APP_HOME: elsewhere };
  assert.equal(moved.event("UserPromptSubmit", { prompt: "hi" }, env), "");
});

const wholeWords = [
  ["go, ship it", true],
  ["ok go", true],
  ["goal: ship it", false],
  ["go\u00f1o", false],
  ["approvedness", false],
  ["apruebo\u00f3", false],
];

for (const [prompt, approved] of wholeWords)
  test(`"${prompt}" approves the plan: ${approved}`, () => {
    const box = scratch();
    box.post("Write", { file_path: "/work/demo/.claude/plans/draft.md" });
    box.event("UserPromptSubmit", { prompt });
    assert.equal(Boolean(box.pointer().approved), approved);
  });
