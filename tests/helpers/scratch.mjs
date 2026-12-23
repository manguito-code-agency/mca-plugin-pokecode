import { spawnSync } from "node:child_process";
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  readdirSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { after } from "node:test";
import { fileURLToPath } from "node:url";
import { runHook } from "../../lib/hook.mjs";
import { createContext } from "../../lib/host.mjs";

export const SESSION = "sess-1";
export const root = join(dirname(fileURLToPath(import.meta.url)), "..", "..");

const made = [];
after(() => {
  for (const path of made) rmSync(path, { recursive: true, force: true });
});

export const plant = (path, content) => {
  mkdirSync(dirname(path), { recursive: true });
  writeFileSync(
    path,
    typeof content === "string" ? content : JSON.stringify(content),
  );
  return path;
};

export const listing = (dir) =>
  existsSync(dir) ? readdirSync(dir, { recursive: true }).sort() : [];

export const json = (path) => JSON.parse(readFileSync(path, "utf8"));

export const scratch = ({ app = true, env = {} } = {}) => {
  const home = mkdtempSync(join(tmpdir(), "pk-"));
  made.push(home);
  const appHome = join(home, ".config", "herdr-app");
  const mod = join(appHome, "mods", "pokecode");
  if (app) mkdirSync(mod, { recursive: true });
  const state = join(home, ".local", "state", "pokecode");
  const agents = join(state, "agents");
  const clock = { offset: 0 };
  const waits = [];
  const context = (extra = {}) =>
    createContext({
      home,
      env: { HC_TERMINAL_ID: "t7", ...env, ...extra },
      now: () => Date.now() + clock.offset,
      wait: (ms) => waits.push(ms),
    });
  const run = (payload, extra) =>
    runHook(context(extra), { session_id: SESSION, ...payload });
  const event = (name, fields = {}, extra) =>
    run({ hook_event_name: name, ...fields }, extra);
  const helper = (name, id, fields) =>
    event(name, { agent_id: id, agent_type: "planner", ...fields });
  const file = (id, kind, session = SESSION) =>
    join(agents, `${session}__${id}.${kind}.json`);
  return {
    home,
    mod,
    state,
    agents,
    clock,
    waits,
    context,
    run,
    event,
    file,
    begin: (id = "a1", fields = {}) => helper("SubagentStart", id, fields),
    finish: (id = "a1", fields = {}) => helper("SubagentStop", id, fields),
    tool: (name, input, id = "a1", fields = {}) =>
      helper("PreToolUse", id, {
        tool_name: name,
        tool_use_id: `toolu_${name}`,
        tool_input: input,
        ...fields,
      }),
    launch: (input, fields = {}) =>
      event("PreToolUse", {
        tool_name: "Agent",
        tool_use_id: "toolu_1",
        tool_input: input,
        ...fields,
      }),
    stop: (message, fields = {}) =>
      event("Stop", { last_assistant_message: message, ...fields }),
    post: (tool, input, fields = {}) =>
      event("PostToolUse", {
        tool_name: tool,
        tool_input: input,
        ...fields,
      }),
    say: (id = "lead") => json(file(id, "say")),
    start: (id = "a1") => json(file(id, "start")),
    done: (id = "a1") => json(file(id, "done")),
    pointer: (session = SESSION) =>
      json(join(state, "progress", `${session}.json`)),
    hasPointer: (session = SESSION) =>
      existsSync(join(state, "progress", `${session}.json`)),
    cues: () =>
      listing(join(state, "cues")).map((name) =>
        json(join(state, "cues", name)),
      ),
    plantUi: (ui) => plant(join(mod, ".pokecode-ui.json"), ui),
    transcript: (records, name = "agent") =>
      plant(
        join(home, `${name}-${records.length}-${Math.random()}.jsonl`),
        records.map((record) => JSON.stringify(record)).join("\n"),
      ),
  };
};

export const MODEL_FILE = "features/progress/progress.model.js";
export const APP_MODELS = {
  claude: String.raw`const CHECKLIST_PATH = /\/\.claude\/human-plan\/x/;`,
  today: String.raw`const CHECKLIST_PATH = /\/(?:\.claude|\.agents\/state)\/human-plan\/[^/]+\/CHECKLIST\.md$/;`,
  both: String.raw`const CHECKLIST_PATH =
  /\/(?:\.claude|\.agents\/state)\/human-plan\/x/;`,
  comment: String.raw`// agents\/state
const CHECKLIST_PATH = /\/\.claude\/human-plan\/x/;`,
};

export const assistant = (...content) => ({
  type: "assistant",
  message: { role: "assistant", content },
});

export const text = (value) => ({ type: "text", text: value });

export const spawnScript = (
  home,
  script,
  { input = "", env = {}, cwd = home } = {},
) =>
  spawnSync(process.execPath, [join(root, script)], {
    cwd,
    input,
    env: { HOME: home, USERPROFILE: home, ...env },
    encoding: "utf8",
    timeout: 60_000,
    maxBuffer: 1024 * 1024,
  });
