import { createHash } from "node:crypto";
import { statSync } from "node:fs";
import { basename, dirname, isAbsolute, join, normalize } from "node:path";
import {
  MAX_AGE_MS,
  POINTER_VERSION,
  ensureStateDirs,
  pointerFile,
  sessionLock,
  stateDir,
  viewState,
} from "./app.mjs";
import { leadId } from "./host.mjs";
import { withLock } from "./lock.mjs";
import { prune, readJson, writeJson } from "./store.mjs";
import { clip, cutLines, label, short } from "./text.mjs";
import { expandHome } from "./transcript.mjs";

const TOPICS_MAX = 5;
const TASKS_MAX = 50;
const TASK_SUBJECT_MAX = 140;
const NEXT_MAX_CHARS = 240;
const PATH_LIMIT = 1000;
const CHECKLIST_PATH =
  /\/\.(?:claude|agents\/state)\/human-plan\/([^/]+)\/CHECKLIST\.md$/;
const PLAN_PATH = /\/\.(?:claude|agents\/state)\/plans\/([^/]+)\.md$/;
const TEMPLATE_PLAN = "TEMPLATE";
const DELETED = "deleted";
const STATE_ROOT = /^(.*\/(?:\.claude|\.agents\/state))\//;
const APPROVAL =
  /^(?:ok\b[\s,.:;!-]*)?(?:(?:approved?|aprobado|apruebo)(?![\p{L}\p{M}\p{N}_])|go(?: ahead(?![\p{L}\p{M}\p{N}_])|(?=[\s.!]*$)))/iu;
const REFUSAL =
  /\?|(?<![\p{L}\p{M}\p{N}_])(?:not|no|yet|but|wait|never|nothing|don['’]t|except|until|only|cancel|later|pero|espera|cuando|todavía|nunca)(?![\p{L}\p{M}\p{N}_])/iu;
const SENTENCE_END = /[.!](?=\s|$)|\n/;
const PASTED_BLOCK =
  /<pasted_content[^<>]{0,200}>[\s\S]*?(?:<\/pasted_content[^<>]{0,200}>|$)/gi;
const PASTED_END = /<\/pasted_content[^<>]{0,200}>/gi;
const NEXT_LINE = /^[\s*_>]*Next:(.*)/;
const NEXT_LEAD = /^[\s*_]+/;
const TASK_STATUS = {
  pending: "pending",
  in_progress: "running",
  completed: "done",
};

const readPointer = (ctx, session) => {
  const known = readJson(pointerFile(ctx, session));
  return known?.v === POINTER_VERSION &&
    Array.isArray(known.topics) &&
    Array.isArray(known.tasks)
    ? known
    : null;
};

const blankPointer = (ctx, payload) => ({
  v: POINTER_VERSION,
  session: payload.session_id,
  terminal: leadId(ctx),
  cwd: payload.cwd ?? null,
  updated: 0,
  topics: [],
  approved: null,
  tasks: [],
  next: null,
});

const savePointer = (ctx, payload, pointer) => {
  writeJson(ctx, pointerFile(ctx, payload.session_id), {
    ...pointer,
    terminal: leadId(ctx) ?? pointer.terminal,
    cwd: payload.cwd ?? pointer.cwd,
    updated: ctx.now(),
  });
  prune(ctx, stateDir(ctx, "progress"), MAX_AGE_MS.progress);
};

const changePointer = (ctx, payload, change, { create = true } = {}) => {
  const session = payload.session_id;
  if (!create && !readPointer(ctx, session)) return;
  ensureStateDirs(ctx, "progress");
  withLock(ctx, sessionLock(ctx, "progress", session), () => {
    const known = readPointer(ctx, session) ?? blankPointer(ctx, payload);
    const changed = change(known);
    if (changed) savePointer(ctx, payload, changed);
  });
};

const absolutePath = (ctx, rawPath) => {
  if (typeof rawPath !== "string" || !rawPath || rawPath.length > PATH_LIMIT)
    return "";
  const path = normalize(expandHome(rawPath, ctx.home));
  return isAbsolute(path) ? path : "";
};

const bindingOf = (ctx, rawPath) => {
  const path = absolutePath(ctx, rawPath);
  const checklist = CHECKLIST_PATH.exec(path);
  if (checklist) return { topic: checklist[1], field: "checklist", path };
  const plan = PLAN_PATH.exec(path);
  if (plan && plan[1] !== TEMPLATE_PLAN)
    return { topic: plan[1], field: "plan", path };
  return null;
};

const rootOf = (path) => STATE_ROOT.exec(path ?? "")?.[1] ?? "";

const folderId = (path) => {
  try {
    const { dev, ino } = statSync(path, { bigint: true });
    return `${dev}:${ino}`;
  } catch {
    return path;
  }
};

const sameRoot = (entry, path) => {
  const known = rootOf(entry.checklist ?? entry.plan);
  const root = rootOf(path);
  return known === root || folderId(known) === folderId(root);
};

const withBinding = (pointer, { topic, field, path }, now) => {
  const [first] = pointer.topics;
  if (first?.topic === topic && first[field] === path) return null;
  const known = pointer.topics.find(
    (entry) => entry.topic === topic && sameRoot(entry, path),
  );
  const entry = {
    topic,
    checklist: known?.checklist ?? null,
    plan: known?.plan ?? null,
    [field]: path,
    at: now,
  };
  const others = pointer.topics.filter((item) => item.topic !== topic);
  return { ...pointer, topics: [entry, ...others].slice(0, TOPICS_MAX) };
};

const bindPath = (ctx, payload) => {
  const binding = bindingOf(ctx, payload.tool_input?.file_path);
  if (!binding) return;
  changePointer(ctx, payload, (pointer) =>
    withBinding(pointer, binding, ctx.now()),
  );
};

const onRead = (ctx, payload) => {
  if (payload.tool_name === "Read" && !payload.agent_id) bindPath(ctx, payload);
};

const onPlanMode = (ctx, payload) => {
  const path = absolutePath(
    ctx,
    payload.tool_response?.filePath ?? payload.tool_input?.planFilePath,
  );
  if (
    dirname(path) !== join(ctx.home, ".claude", "plans") ||
    !path.endsWith(".md")
  )
    return;
  const at = ctx.now();
  const binding = { topic: basename(path, ".md"), field: "plan", path };
  changePointer(ctx, payload, (pointer) => ({
    ...(withBinding(pointer, binding, at) ?? pointer),
    approved: { at, via: "plan-mode", plan: path },
  }));
};

const typedOf = (prompt) =>
  clip(prompt).replace(PASTED_BLOCK, " ").replace(PASTED_END, " ").trim();

const isApproval = (prompt) => {
  if (typeof prompt !== "string") return false;
  const typed = typedOf(prompt);
  const said = APPROVAL.exec(typed);
  if (!said) return false;
  const [sentence] = typed.slice(said[0].length).split(SENTENCE_END, 1);
  return !REFUSAL.test(sentence);
};

const markApproval = (ctx, payload) => {
  if (!isApproval(payload.prompt)) return;
  changePointer(
    ctx,
    payload,
    (pointer) => {
      const plan = pointer.topics[0]?.plan ?? null;
      if (!plan) return null;
      return { ...pointer, approved: { at: ctx.now(), via: "chat", plan } };
    },
    { create: false },
  );
};

const onPrompt = (ctx, payload) => {
  markApproval(ctx, payload);
  if (leadId(ctx) === null) return "";
  const state = viewState(ctx, payload);
  if (state === null) return "";
  return `${JSON.stringify({
    hookSpecificOutput: {
      hookEventName: "UserPromptSubmit",
      additionalContext: `PokeCode Progress view: ${state}`,
    },
  })}\n`;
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
  const cleaned = label(value);
  return cleaned.includes("[redacted]") ? fingerprint(String(value)) : cleaned;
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

const taskEvent = (status, from) => (ctx, payload) =>
  recordTask(
    ctx,
    payload,
    taskId(payload.task_id),
    status,
    payload.task_subject,
    from,
  );

const dropTask = (ctx, payload, id) =>
  changePointer(ctx, payload, (pointer) => ({
    ...earlyStatus(pointer, id, DELETED),
    tasks: pointer.tasks.filter((item) => item.id !== id),
  }));

const onTaskUpdate = (ctx, payload) => {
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
};

const onTodos = (ctx, payload) => {
  const todos = payload.tool_input?.todos;
  if (!Array.isArray(todos)) return;
  const at = ctx.now();
  const tasks = todos
    .slice(0, TASKS_MAX)
    .filter((todo) => typeof todo?.content === "string" && todo.content.trim())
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
};

const nextLineOf = (message) => {
  if (typeof message !== "string") return "";
  const lines = cutLines(message.slice(-20_000)).split(/\r?\n/);
  for (let index = lines.length - 1; index >= 0; index--) {
    const rest = NEXT_LINE.exec(lines[index])?.[1].replace(NEXT_LEAD, "");
    if (rest) return short(rest, NEXT_MAX_CHARS);
  }
  return "";
};

const onNext = (ctx, payload) => {
  if (payload.agent_id) return;
  const next = nextLineOf(payload.last_assistant_message);
  if (!next) return;
  changePointer(
    ctx,
    payload,
    (pointer) => (pointer.next === next ? null : { ...pointer, next }),
    { create: false },
  );
};

const POST_TOOL = {
  Edit: bindPath,
  Write: bindPath,
  MultiEdit: bindPath,
  ExitPlanMode: onPlanMode,
  TaskUpdate: onTaskUpdate,
  TodoWrite: onTodos,
};

const onPostTool = (ctx, payload) => {
  if (Object.hasOwn(POST_TOOL, payload.tool_name))
    POST_TOOL[payload.tool_name](ctx, payload);
};

const HANDLERS = {
  PreToolUse: onRead,
  PostToolUse: onPostTool,
  UserPromptSubmit: onPrompt,
  TaskCreated: taskEvent("pending", "created"),
  TaskCompleted: taskEvent("done"),
  Stop: onNext,
};

export const trackProgress = (ctx, payload) =>
  Object.hasOwn(HANDLERS, payload.hook_event_name)
    ? (HANDLERS[payload.hook_event_name](ctx, payload) ?? "")
    : "";
