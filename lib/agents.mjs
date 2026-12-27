import { existsSync } from "node:fs";
import { dirname, join } from "node:path";
import {
  CUE_VERSION,
  MAX_AGE_MS,
  agentFile,
  cueFile,
  ensureStateDirs,
  safeId,
  stateDir,
} from "./app.mjs";
import { helperCue } from "./cues.mjs";
import { leadId } from "./host.mjs";
import {
  claimDescription,
  onLaunched,
  queueLaunch,
  startLine,
} from "./launch.mjs";
import { firstUsable, narration, progressLine } from "./narrate.mjs";
import {
  agentLock,
  endSession,
  forgetTerminal,
  hasEndedSession,
  revive,
  sessionOver,
} from "./session.mjs";
import {
  files,
  prune,
  readJson,
  readText,
  remove,
  writeJson,
} from "./store.mjs";
import { SAY_MAX_CHARS, label, plain, redact, short, spoken } from "./text.mjs";
import {
  actualOf,
  awaitClosingReport,
  leadTranscript,
  reportOf,
  transcriptOf,
  transcriptRecords,
} from "./transcript.mjs";

const RUNNING_STALE_MS = 10 * 60 * 1000;
const PROGRESS_EVERY_MS = 15 * 1000;
const BEAT_EVERY_MS = 60 * 1000;
const TOUCH_GAP_MS = 1500;
const TOUCH_REFRESH_MS = 20 * 1000;
const TOUCH_NAME_MAX = 80;
const AGENT_DEPTH = 8;
const FRONT_VALUE_LIMIT = 200;
const TASKS_LIMIT = 50;
const DEFAULT_TYPE = "general-purpose";
const INHERIT = "inherit";
const LEAD_ID = "lead";
const WORKING = "Working on it";
const LAUNCH_TOOLS = new Set(["Agent", "Task"]);
const STOP_TOOL = "TaskStop";
const FINISH_CUES = new Set([
  "agentDone",
  "agentFail",
  "allDone",
  "gateFail",
  "gatePass",
]);
const REVIVING = new Set(["SessionStart", "UserPromptSubmit"]);
const FRONTMATTER = /^---\r?\n([\s\S]*?)\r?\n---/;
const TOUCH_OPS = {
  Read: "read",
  Edit: "edit",
  MultiEdit: "edit",
  NotebookEdit: "edit",
  Write: "write",
};

const typeOf = (value) => label(value || DEFAULT_TYPE);

const identity = (ctx, payload) => ({
  id: payload.agent_id,
  type: typeOf(payload.agent_type),
  session: payload.session_id,
  terminal: leadId(ctx),
  cwd: payload.cwd ?? null,
});

const frontmatterValue = (block, key) => {
  const match = new RegExp(`^${key}:[ \\t]*(.+)$`, "m").exec(block);
  return match
    ? label(
        match[1]
          .slice(0, FRONT_VALUE_LIMIT)
          .replace(/(?<!\s)\s+#.*/, "")
          .replace(/^["']|["']$/g, "")
          .trim(),
      )
    : "";
};

const roleRoots = (ctx, cwd) => {
  const dirs = [];
  let dir = typeof cwd === "string" ? cwd : "";
  for (let depth = 0; dir && depth < AGENT_DEPTH; depth++) {
    dirs.push(dir);
    const parent = dirname(dir);
    if (parent === dir) break;
    dir = parent;
  }
  return ctx.harness.roleRoots(ctx, dirs);
};

const configured = (ctx, type, cwd) => {
  const name = safeId(type);
  for (const dir of name ? roleRoots(ctx, cwd) : []) {
    const text = readText(ctx.harness.roleFile(dir, name));
    if (text === null) continue;
    const block = FRONTMATTER.exec(text)?.[1] ?? "";
    return {
      model: frontmatterValue(block, "model") || INHERIT,
      effort: frontmatterValue(block, "effort") || INHERIT,
    };
  }
  return { model: INHERIT, effort: INHERIT };
};

const writeLine = (ctx, payload, id, say) =>
  writeJson(ctx, agentFile(ctx, payload.session_id, id, "say"), {
    terminal: leadId(ctx),
    at: ctx.now(),
    ...say,
  });

const writeLeadSay = (ctx, payload, say) =>
  writeLine(ctx, payload, LEAD_ID, {
    transcript: leadTranscript(ctx, payload),
    cwd: payload.cwd ?? null,
    ...say,
  });

const writeAgentSay = (ctx, payload, say) =>
  writeLine(ctx, payload, payload.agent_id, {
    agent: payload.agent_id,
    ...say,
  });

let cueCount = 0;

export const writeCue = (
  ctx,
  payload,
  event,
  agent = payload.agent_id ?? null,
) => {
  if (!event) return;
  ensureStateDirs(ctx, "cues");
  const at = ctx.now();
  writeJson(ctx, cueFile(ctx, at, cueCount++), {
    v: CUE_VERSION,
    event,
    session: payload.session_id ?? null,
    agent,
    at,
  });
  prune(ctx, stateDir(ctx, "cues"), MAX_AGE_MS.cues);
};

const dropFinishCues = (ctx, session, agent) => {
  const dir = stateDir(ctx, "cues");
  for (const name of files(dir)) {
    const cue = readJson(join(dir, name));
    if (
      cue?.session === session &&
      cue.agent === agent &&
      FINISH_CUES.has(cue.event)
    )
      remove(join(dir, name));
  }
};

const touchOf = (payload, now) => {
  const op = Object.hasOwn(TOUCH_OPS, payload.tool_name)
    ? TOUCH_OPS[payload.tool_name]
    : null;
  const input = payload.tool_input ?? {};
  const path = input.file_path ?? input.notebook_path;
  const name = typeof path === "string" ? (path.split("/").at(-1) ?? "") : "";
  if (!op || !name) return null;
  return { op, file: redact(name).slice(0, TOUCH_NAME_MAX), at: now };
};

const worthRecording = (known, touch) => {
  if (touch === null) return false;
  if (!known) return true;
  if (touch.at - known.at < TOUCH_GAP_MS) return false;
  return (
    known.file !== touch.file ||
    known.op !== touch.op ||
    touch.at - known.at >= TOUCH_REFRESH_MS
  );
};

const onBeat = (ctx, payload, now, touch) => {
  const path = agentFile(ctx, payload.session_id, payload.agent_id, "start");
  const start = readJson(path);
  if (!start) return null;
  const transcript = start.transcript || transcriptOf(ctx, payload);
  const recorded = Boolean(start.transcript) || !transcript;
  const beating = now - (start.beat ?? 0) >= BEAT_EVERY_MS || !recorded;
  const touching = worthRecording(start.touch, touch);
  if (!beating && !touching) return { ...start, transcript };
  agentLock(ctx, payload.session_id, () => {
    const fresh = readJson(path);
    if (!fresh) return;
    writeJson(ctx, path, {
      ...fresh,
      ...(transcript ? { transcript } : {}),
      ...(beating ? { beat: now } : {}),
      ...(touching ? { touch } : {}),
    });
  });
  return { ...start, transcript };
};

const isOver = (ctx, payload, start) => {
  const done = readJson(
    agentFile(ctx, payload.session_id, payload.agent_id, "done"),
  );
  return hasEnded({ start, done });
};

const onProgress = (ctx, payload) => {
  const at = ctx.now();
  const start = onBeat(ctx, payload, at, touchOf(payload, at));
  if (!start || isOver(ctx, payload, start)) return;
  const line = progressLine(payload.tool_name, payload.tool_input ?? {});
  if (line === null) return;
  const path = agentFile(ctx, payload.session_id, payload.agent_id, "say");
  const known = readJson(path);
  const since = known?.at ?? 0;
  if (ctx.now() - since < PROGRESS_EVERY_MS) return;
  const text = short(
    firstUsable(narration(ctx, start.transcript, since), line) || WORKING,
    SAY_MAX_CHARS,
  );
  if (text === known?.text) return;
  agentLock(ctx, payload.session_id, () => {
    const id = payload.agent_id;
    if (sessionOver(ctx, payload.session_id, id)) return;
    if (!isOver(ctx, payload, start))
      writeAgentSay(ctx, payload, { kind: "progress", text });
  });
};

const onLaunch = (ctx, payload) => {
  const input = payload.tool_input ?? {};
  const type = typeOf(input.subagent_type);
  const description = spoken(input.description);
  queueLaunch(ctx, payload, type, description);
  if (payload.agent_id) return;
  writeLeadSay(ctx, payload, { kind: "launch", type, text: description });
};

const onToolCall = (ctx, payload) => {
  if (LAUNCH_TOOLS.has(payload.tool_name)) return onLaunch(ctx, payload);
  if (payload.agent_id) onProgress(ctx, payload);
};

const helperRecords = (ctx, session) => {
  const dir = stateDir(ctx, "agents");
  const prefix = `${safeId(session)}__`;
  return files(dir)
    .filter((name) => name.startsWith(prefix) && name.endsWith(".start.json"))
    .map((name) => ({
      start: readJson(join(dir, name)),
      done: readJson(join(dir, name.replace(/\.start\.json$/, ".done.json"))),
    }))
    .filter(({ start }) => start);
};

const hasEnded = ({ start, done }) =>
  Boolean(done) && done.ended >= start.started;

const runningHelpers = (ctx, session) =>
  helperRecords(ctx, session).filter(
    (record) =>
      !hasEnded(record) &&
      ctx.now() - (record.start.beat ?? record.start.started) <=
        RUNNING_STALE_MS,
  );

const waveSize = (ctx, session) => {
  const spans = helperRecords(ctx, session)
    .filter(hasEnded)
    .map(({ start, done }) => [start.started, done.ended])
    .sort((one, other) => one[0] - other[0]);
  let size = 0;
  let reach = 0;
  for (const [from, to] of spans) {
    const fresh = from > reach;
    size = fresh ? 1 : size + 1;
    reach = fresh ? to : Math.max(reach, to);
  }
  return size;
};

const onStart = (ctx, payload) => {
  if (!payload.agent_id || !payload.agent_type) return;
  const record = identity(ctx, payload);
  const { session_id: session, agent_id: id } = payload;
  const transcript = transcriptOf(ctx, payload);
  const settings = configured(ctx, record.type, payload.cwd);
  agentLock(ctx, session, () => {
    revive(ctx, session);
    const named = readJson(agentFile(ctx, session, id, "named"));
    const description = named
      ? spoken(named.description)
      : claimDescription(ctx, session, record.type);
    remove(agentFile(ctx, session, id, "stop"));
    writeJson(ctx, agentFile(ctx, session, id, "start"), {
      ...record,
      ...settings,
      ...(transcript ? { transcript } : {}),
      description,
      started: ctx.now(),
    });
    writeAgentSay(ctx, payload, {
      kind: "start",
      text: startLine(description),
    });
  });
  writeCue(ctx, payload, "agentStart");
};

const claudeClosing = (ctx, payload) => {
  try {
    return payload.agent_transcript_path
      ? awaitClosingReport(ctx, payload.agent_transcript_path)
      : { records: [], report: "" };
  } catch {
    return { records: [], report: "" };
  }
};

const closingOf = (ctx, payload) =>
  (ctx.harness.closing ?? claudeClosing)(ctx, payload);

const finishFacts = (payload, { records, report }) => {
  const actual = actualOf(records);
  const facts = { output: plain(report || payload.last_assistant_message) };
  if (actual.model) facts.model = label(actual.model);
  if (actual.effort) facts.effort = label(actual.effort);
  return facts;
};

const describeTasks = (ctx, payload) => {
  let own = "";
  const tasks = Array.isArray(payload.background_tasks)
    ? payload.background_tasks.slice(0, TASKS_LIMIT)
    : [];
  for (const task of tasks) {
    if (!task?.id || !task.description) continue;
    const description = spoken(task.description);
    if (task.id === payload.agent_id) own = description;
    if (existsSync(agentFile(ctx, payload.session_id, task.id, "start"))) {
      writeJson(ctx, agentFile(ctx, payload.session_id, task.id, "desc"), {
        description,
      });
    }
  }
  return own;
};

const finishHelper = (ctx, payload, own, closing) => {
  const { session_id: session, agent_id: id } = payload;
  if (sessionOver(ctx, session, id)) return;
  const file = (kind) => agentFile(ctx, session, id, kind);
  const ended = ctx.now();
  const prior = readJson(file("done"));
  const started = readJson(file("start"))?.started ?? 0;
  const stopped = prior?.stopped === true && prior.ended >= started;
  remove(file("say"));
  writeJson(ctx, file("done"), {
    ...identity(ctx, payload),
    description: own,
    ...finishFacts(payload, closing),
    ...(stopped ? { stopped } : {}),
    ended,
  });
  if (stopped) return;
  writeCue(
    ctx,
    payload,
    helperCue({
      report: closing.report || payload.last_assistant_message,
      last: runningHelpers(ctx, session).length === 0,
      wave: waveSize(ctx, session),
    }),
  );
};

const onStop = (ctx, payload) => {
  if (!payload.agent_id) return;
  const session = payload.session_id;
  const own = agentLock(ctx, session, () => describeTasks(ctx, payload));
  if (!payload.agent_type) return;
  const closing = closingOf(ctx, payload);
  agentLock(ctx, session, () => finishHelper(ctx, payload, own, closing));
};

const flagStopped = (ctx, payload, id) =>
  writeJson(ctx, agentFile(ctx, payload.session_id, id, "stop"), {});

const markStopped = (ctx, payload, id, done) => {
  if (done.stopped) return;
  writeJson(ctx, agentFile(ctx, payload.session_id, id, "done"), {
    ...done,
    stopped: true,
  });
  flagStopped(ctx, payload, id);
  dropFinishCues(ctx, payload.session_id, id);
  writeCue(ctx, payload, "agentFail", id);
};

const stopHelper = (ctx, payload, id) => {
  const file = (kind) => agentFile(ctx, payload.session_id, id, kind);
  const start = readJson(file("start"));
  if (!start) return;
  const done = readJson(file("done"));
  if (hasEnded({ start, done }))
    return markStopped(ctx, payload, start.id, done);
  const desc = readJson(file("desc"));
  remove(file("say"));
  writeJson(ctx, file("done"), {
    id: start.id,
    type: start.type,
    session: start.session,
    terminal: start.terminal ?? null,
    cwd: start.cwd ?? null,
    description: start.description || desc?.description || "",
    model: start.model ?? INHERIT,
    effort: start.effort ?? INHERIT,
    output: "",
    stopped: true,
    ended: ctx.now(),
  });
  flagStopped(ctx, payload, id);
  writeCue(ctx, payload, "agentFail", start.id);
};

const onTaskStop = (ctx, payload) => {
  const id = payload.tool_input?.task_id ?? payload.tool_response?.task_id;
  if (!id) return;
  agentLock(ctx, payload.session_id, () => stopHelper(ctx, payload, id));
};

const retyped = (ctx, payload) => {
  const named = payload.tool_response?.namedType;
  if (!named) return {};
  const type = typeOf(named);
  return { type, ...configured(ctx, type, payload.cwd) };
};

const onToolDone = (ctx, payload) => {
  if (LAUNCH_TOOLS.has(payload.tool_name))
    return onLaunched(ctx, payload, writeLine, retyped(ctx, payload));
  onTaskStop(ctx, payload);
};

const onTurnEnd = (ctx, payload) => {
  if (payload.agent_id) return;
  let message = payload.last_assistant_message;
  if (typeof message !== "string" || !message.trim()) {
    message = reportOf(transcriptRecords(ctx, payload.transcript_path));
  }
  const text = spoken(message);
  if (!text || hasEndedSession(ctx, payload.session_id)) return;
  writeLeadSay(ctx, payload, { kind: "reply", type: null, text });
};

const HANDLERS = {
  PreToolUse: onToolCall,
  PostToolUse: onToolDone,
  SubagentStart: onStart,
  SubagentStop: onStop,
  Stop: onTurnEnd,
  SessionEnd: endSession,
};

export const trackAgents = (ctx, payload) => {
  const event = payload.hook_event_name;
  forgetTerminal(ctx, payload);
  if (REVIVING.has(event))
    return payload.agent_id ? undefined : revive(ctx, payload.session_id);
  if (!Object.hasOwn(HANDLERS, event)) return;
  const launch = LAUNCH_TOOLS.has(payload.tool_name);
  const quiet = event === "PreToolUse" && !launch;
  const tracked = launch || payload.tool_name === STOP_TOOL;
  if (event === "PostToolUse" && !tracked) return;
  if (quiet && !payload.agent_id) return;
  ensureStateDirs(ctx, "agents", "pending");
  try {
    HANDLERS[event](ctx, payload);
  } finally {
    if (!quiet) {
      prune(ctx, stateDir(ctx, "agents"), MAX_AGE_MS.agents);
      prune(ctx, stateDir(ctx, "pending"), MAX_AGE_MS.pending);
    }
  }
};
