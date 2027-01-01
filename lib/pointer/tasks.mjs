import { createHash } from "node:crypto";
import { redact, short } from "../text.mjs";
import { changePointer } from "./record.mjs";

const TASKS_MAX = 50;
const TASK_SUBJECT_MAX = 140;
const PLAIN_ID = /^[\w.:-]{1,80}$/;
const DELETED = "deleted";
const TASK_STATUS = {
  pending: "pending",
  in_progress: "running",
  completed: "done",
};

const withTask = (pointer, task) => {
  const index = pointer.tasks.findIndex((item) => item.id === task.id);
  if (index < 0)
    return { ...pointer, tasks: [...pointer.tasks, task].slice(-TASKS_MAX) };
  return {
    ...pointer,
    tasks: pointer.tasks.map((item, at) => (at === index ? task : item)),
  };
};

const fingerprint = (value) =>
  `id-${createHash("sha256").update(value).digest("hex").slice(0, 12)}`;

const taskId = (value) => {
  if (typeof value !== "string" && typeof value !== "number") return "";
  const id = String(value);
  if (id === "") return "";
  return PLAIN_ID.test(id) && redact(id) === id ? id : fingerprint(id);
};

const earlyStatus = (pointer, id, status) => {
  const entries = Object.entries({ ...pointer.early, [id]: status });
  return {
    ...pointer,
    early: Object.fromEntries(entries.slice(-TASKS_MAX)),
  };
};

const earlyOf = (pointer, id) =>
  Object.hasOwn(pointer.early ?? {}, id) ? pointer.early[id] : undefined;

const recordTask = (ctx, payload, id, status, subject, from) => {
  if (!id) return;
  changePointer(ctx, payload, (pointer) => {
    const known = pointer.tasks.find((item) => item.id === id);
    const text = subject
      ? short(subject, TASK_SUBJECT_MAX)
      : (known?.subject ?? "");
    const early = earlyOf(pointer, id);
    if (early === DELETED) return null;
    if (!text) {
      const worthKeeping = from === "update" && (status !== "pending" || early);
      return worthKeeping ? earlyStatus(pointer, id, status) : null;
    }
    const next =
      from === "created" ? (known?.status ?? early ?? status) : status;
    return withTask(pointer, {
      id,
      subject: text,
      status: next,
      at: ctx.now(),
    });
  });
};

const leadOnly = (handle) => (ctx, payload) => {
  if (!payload.agent_id) handle(ctx, payload);
};

export const taskEvent = (status, from) =>
  leadOnly((ctx, payload) =>
    recordTask(
      ctx,
      payload,
      taskId(payload.task_id),
      status,
      payload.task_subject,
      from,
    ),
  );

const dropTask = (ctx, payload, id) =>
  changePointer(ctx, payload, (pointer) => ({
    ...earlyStatus(pointer, id, DELETED),
    tasks: pointer.tasks.filter((item) => item.id !== id),
  }));

export const onTaskUpdate = leadOnly((ctx, payload) => {
  const input = payload.tool_input ?? {};
  const id = taskId(input.taskId ?? input.task_id);
  if (!id) return;
  if (input.status === "deleted") return dropTask(ctx, payload, id);
  if (!Object.hasOwn(TASK_STATUS, input.status)) return;
  recordTask(
    ctx,
    payload,
    id,
    TASK_STATUS[input.status],
    typeof input.subject === "string" ? input.subject : "",
    "update",
  );
});

export const onTodos = leadOnly((ctx, payload) => {
  const todos = payload.tool_input?.todos;
  if (!Array.isArray(todos)) return;
  const at = ctx.now();
  const tasks = todos
    .filter((todo) => typeof todo?.content === "string" && todo.content.trim())
    .slice(0, TASKS_MAX)
    .map((todo, index) => ({
      id: `todo-${index + 1}`,
      subject: short(todo.content, TASK_SUBJECT_MAX),
      status: Object.hasOwn(TASK_STATUS, todo.status)
        ? TASK_STATUS[todo.status]
        : "pending",
      at,
    }));
  if (todos.length > 0 && tasks.length === 0) return;
  changePointer(ctx, payload, (pointer) => ({ ...pointer, tasks }));
});
