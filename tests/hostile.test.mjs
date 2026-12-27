import { test } from "node:test";
import assert from "node:assert/strict";
import { join } from "node:path";
import {
  APP_MODELS,
  MODEL_FILE,
  SESSION,
  assistant,
  plant,
  scratch,
  spawnScript,
  text,
} from "./helpers/scratch.mjs";

const CPU_LIMIT_MS = 2000;
const SIZE = 19_000;

const fill = (unit) => unit.repeat(Math.ceil(SIZE / unit.length));
const wrap = (lead, unit, tail) => `${lead}${fill(unit)}${tail}`;

const HOSTILE = [
  wrap("", " ", "x"),
  wrap("|", " ", "x"),
  wrap("Next:", " ", "\u2028x"),
  wrap("Gate: ", " ", "x\u2028"),
  wrap("", "*", "a"),
  wrap("x", "*", "a"),
  wrap("", "_", "a"),
  wrap("", ")", "a"),
  wrap("", "!", "a"),
  wrap("", "[", ""),
  wrap("", "[](", ""),
  wrap("", "<pasted_content", ""),
  wrap("", "a-", ""),
  wrap("1-", "1", "!"),
  wrap("", "```x", ""),
  wrap("", 'a="', ""),
  wrap("", "key: ", ""),
  wrap("", "Bearer ", ""),
  wrap("", "--token ", ""),
  wrap("", "://", ""),
  wrap("", "A/", ""),
  wrap("run ", "to ", ""),
  wrap("cat ", "a.a/ ", ""),
  wrap("sed ", "-a ", ""),
  wrap("python3 ", "-a ", ""),
  wrap("echo ", "> ", ""),
  wrap("pnpm ", "test: ", ""),
  wrap("git ", "-c a ", ""),
  wrap("/a/.claude/", ".claude/", ""),
  wrap("effort: ", " ", "x"),
  fill("  |\n"),
  wrap("", "**password** ", ""),
  wrap("password:", "*", ""),
  wrap("", 'password\\"', ""),
  wrap("", "token: string ", ""),
  wrap("", "authorization: ", ""),
  wrap("|", " password |", ""),
  wrap("", "--a-", ""),
  wrap("--", "key", ""),
  wrap("", "-u a:", ""),
  wrap("-u ", "a", ""),
  wrap("", "sk-", ""),
  wrap("", "?sig=", ""),
  wrap("", "password: '", ""),
  wrap("", 'password: "a"', ""),
  wrap("password: ", "'a'", ""),
  wrap("password: ", "a'", ""),
  wrap("", "password: “", ""),
  wrap("password: ‘", "’a", ""),
  wrap("", "password: ```\n", ""),
  wrap("password: ```\n", "a\n", ""),
  wrap("`", "password=a ", ""),
  wrap("", "`password=a ", ""),
  wrap("", "-u `a:", ""),
  wrap("| ", "`|", ""),
  wrap("", "`", "a"),
  wrap("", "password is ", ""),
  wrap("", "password «", ""),
  wrap("password: «", "»a", ""),
  wrap("credentials: ", "a / ", ""),
  wrap("password: ", "a / ", ""),
  wrap("", "password:\n", ""),
  wrap("", "password:\n```\n", ""),
  wrap("password:\n", "a1", " x"),
  wrap("", "-----BEGIN PRIVATE KEY-----", ""),
  wrap("", "-----BEGIN ", ""),
  wrap("-----BEGIN PRIVATE KEY-----\n", "a\n", ""),
  wrap("", "xoxc-", ""),
  wrap("", "password a ", ""),
  wrap("", "token is ", ""),
  wrap("", "password for ", ""),
  wrap("", "password (", ""),
  wrap("", "name: a value: ", ""),
  wrap("", 'name":"', ""),
  wrap("", "password: |\n ", ""),
  wrap("", "password: |\n", ""),
  wrap("password: |\n", " a\n", ""),
  wrap("", " ", "password: |"),
  wrap("", "mysql -a ", ""),
  wrap("", "docker login ", ""),
  wrap("", "sshpass -p", ""),
  wrap("://:", "?", ""),
  wrap("", "://a:", ""),
  wrap("a", "A", ": x"),
  wrap("", "value: ", ""),
  wrap("", 'value":"', ""),
  wrap("", "password for a is ", ""),
  wrap("", "token of a to ", ""),
  wrap("", "Password:\n\n", ""),
  wrap("", "-----BEGIN PRIVATE KEY----- a ", ""),
  wrap("approved ", "not", ""),
  wrap("approved", " ", "x"),
  wrap("", "`a` ", ""),
  wrap("", "`a b:` ", ""),
  "x ".repeat(2_000_000),
];

const say = (value) => assistant(text(value));
const helper = { agent_id: "a1", agent_type: "planner" };
const PLAN = "/w/.agents/state/plans/a.md";

const tool = (name, input, extra = {}) => ({
  hook_event_name: "PreToolUse",
  tool_name: name,
  tool_input: input,
  ...extra,
});
const post = (name, input, extra = {}) => ({
  ...tool(name, input, extra),
  hook_event_name: "PostToolUse",
});
const event = (name, fields) => ({ hook_event_name: name, ...fields });

const ENTRIES = {
  reply: (value) => [event("Stop", { last_assistant_message: value })],
  "reply from the transcript": (value, box) => [
    event("Stop", { transcript_path: box.transcript([say(value)]) }),
  ],
  prompt: (value) => [event("UserPromptSubmit", { prompt: value })],
  launch: (value) => [
    tool("Agent", { description: value, subagent_type: value }),
    event("SubagentStart", helper),
  ],
  "agent file": (value, box) => {
    const cwd = join(box.home, "ws");
    plant(
      join(cwd, ".claude", "agents", "planner.md"),
      `---\nmodel: ${value.replaceAll("\n", " ")}\neffort: ${fill(" ")}x\n---\n`,
    );
    return [event("SubagentStart", { ...helper, cwd })];
  },
  "helper report": (value, box) => [
    event("SubagentStart", helper),
    event("SubagentStop", {
      ...helper,
      agent_transcript_path: box.transcript([say(value)]),
      background_tasks: [{ id: "a1", description: value }],
    }),
  ],
  "helper last message": (value) => [
    event("SubagentStart", helper),
    event("SubagentStop", { ...helper, last_assistant_message: value }),
  ],
  "helper shell call": (value) => [
    event("SubagentStart", helper),
    tool("Bash", { description: value, command: value }, helper),
  ],
  "helper narration": (value, box) => {
    const record = {
      ...say(value),
      timestamp: new Date(Date.now() + 60_000).toISOString(),
    };
    const agent_transcript_path = box.transcript([record]);
    return [
      event("SubagentStart", { ...helper, agent_transcript_path }),
      tool("Read", { file_path: value }, helper),
    ];
  },
  "lead shell result": (value) => [
    post("Bash", { command: value }),
    post("Bash", { command: `pnpm test ${value}` }),
  ],
  paths: (value) => [
    post("Write", { file_path: value }),
    post("Write", { file_path: `/${value}/.claude/plans/a.md` }),
    post("ExitPlanMode", { planFilePath: value }),
    post("TaskStop", { task_id: value }),
  ],
  tasks: (value) => [
    event("TaskCreated", { task_id: value, task_subject: value }),
    post("TaskUpdate", { taskId: "1", status: "completed", subject: value }),
    post("TodoWrite", { todos: [{ content: value, status: "pending" }] }),
  ],
  "next line": (value) => [
    post("Write", { file_path: PLAN }),
    event("Stop", { last_assistant_message: `Next: ${value}` }),
  ],
};

const sessioned = (payload) => ({ session_id: SESSION, ...payload });

for (const [name, build] of Object.entries(ENTRIES))
  test(`hostile long text stays cheap: ${name}`, () => {
    const box = scratch();
    box.plantUi({ open: true, page: "progress" });
    plant(join(box.mod, MODEL_FILE), APP_MODELS.claude);
    const payloads = HOSTILE.flatMap((value) =>
      build(value, box).map(sessioned),
    );
    const result = spawnScript(box.home, "tests/helpers/timed-hook.mjs", {
      input: JSON.stringify({
        home: box.home,
        env: { HC_TERMINAL_ID: "t7" },
        payloads,
      }),
    });
    assert.equal(result.status, 0, result.signal ?? result.stderr);
    const worst = Math.max(...JSON.parse(result.stdout));
    assert.ok(worst < CPU_LIMIT_MS, `${Math.round(worst)} ms of CPU`);
  });
