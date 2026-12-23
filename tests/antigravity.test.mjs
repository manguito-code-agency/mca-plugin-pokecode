import { test } from "node:test";
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { existsSync, mkdirSync, symlinkSync } from "node:fs";
import { join } from "node:path";
import { once } from "node:events";
import { AGY_PID, agy, conversation, logFile } from "./helpers/antigravity.mjs";
import {
  APP_MODELS,
  MODEL_FILE,
  json,
  listing,
  plant,
  root,
  spawnScript,
} from "./helpers/scratch.mjs";

const SECRET = "hunter2-Pr0d!";
const NEUTRAL = "{}\n";
const LEAD = conversation(8);
const HELPER = conversation(9);
const LEAD_ONE = conversation(1);

const terminalOf = (box) => join(box.state, "terminals", "t7.json");
const helperFile = (box, kind) =>
  join(box.agents, `${LEAD}__${HELPER}.${kind}.json`);
const cueNames = (box) => box.cues().map((cue) => cue.event);

const withTranscripts = () => {
  const box = agy();
  box.transcript("P5r.lead", LEAD);
  box.transcript("P5r.helper", HELPER);
  return box;
};

for (const name of ["P1", "P2", "P3", "P4", "P5", "P5r", "P6", "P7", "P8"])
  test(`the recorded session ${name} is answered neutrally`, () => {
    const box = agy();
    for (const output of box.replay(name)) assert.equal(output, NEUTRAL);
    assert.ok(box.records().length > 0);
    for (const record of box.records())
      assert.equal(record.harness, "antigravity");
  });

test("a helper is followed from its launch to its report", () => {
  const box = withTranscripts();
  box.replay("P5r");
  const start = json(helperFile(box, "start"));
  assert.deepEqual(
    [start.type, start.description, start.terminal],
    ["probe", "File Reader", "t7"],
  );
  assert.equal(start.transcript, logFile(box.home, HELPER));
  const done = json(helperFile(box, "done"));
  assert.equal(done.output, "The first word of notes.txt is: apple");
  assert.equal(done.model, "demo-model-low");
  assert.equal(existsSync(helperFile(box, "say")), false);
  assert.ok(cueNames(box).includes("agentStart"));
});

test("two helpers in one turn both finish", () => {
  const box = agy();
  box.replay("P6");
  const done = listing(box.agents).filter((name) =>
    name.endsWith(".done.json"),
  );
  assert.equal(done.length, 2);
});

test("the launch writes a lead line and a role file sets the model", () => {
  const box = agy();
  plant(
    join(box.home, "work", ".agents", "agents", "probe", "agent.md"),
    "---\nmodel: demo-model-high\neffort: high\n---\n",
  );
  const cwd = join(box.home, "work");
  const events = box.events("P5r").map((payload) => ({ ...payload, cwd }));
  const launch = events.findIndex(
    (payload) =>
      payload.hookEventName === "PostToolUse" &&
      payload.toolCall.name === "invoke_subagent",
  );
  events.slice(0, launch + 1).forEach((payload) => box.send(payload));
  const say = json(join(box.agents, `${LEAD}__lead.say.json`));
  assert.deepEqual(
    [say.kind, say.type, say.text],
    ["launch", "probe", "File Reader"],
  );
  events.slice(launch + 1).forEach((payload) => box.send(payload));
  const start = json(helperFile(box, "start"));
  assert.deepEqual([start.model, start.effort], ["demo-model-high", "high"]);
});

test("a helper seen before its launch result takes its type from it", () => {
  const box = agy();
  const events = box.events("P5r");
  const own = events.find((payload) => payload.conversationId === HELPER);
  const launch = events.find(
    (payload) =>
      payload.hookEventName === "PostToolUse" &&
      payload.toolCall.name === "invoke_subagent",
  );
  box.send(own);
  assert.equal(json(helperFile(box, "start")).type, "general-purpose");
  box.send(launch);
  const start = json(helperFile(box, "start"));
  assert.deepEqual([start.type, start.description], ["probe", "File Reader"]);
});

test("a finished helper that runs again is started again", () => {
  const box = withTranscripts();
  box.replay("P5r");
  box.clock.offset = 1000;
  box.send(
    box.call(
      "PreInvocation",
      {
        rootConversationId: LEAD,
        invocationNum: 0,
        initialNumSteps: 6,
      },
      HELPER,
    ),
  );
  const { started } = json(helperFile(box, "start"));
  assert.ok(started > json(helperFile(box, "done")).ended);
});

test("the lead's reply, its Next line and the plan reach the records", () => {
  const box = agy();
  plant(join(box.mod, MODEL_FILE), APP_MODELS.both);
  box.plantUi({ view: "progress" });
  const id = conversation(1);
  plant(
    logFile(box.home, id),
    [
      { type: "USER_INPUT", content: "old" },
      { type: "PLANNER_RESPONSE", content: "old reply" },
    ]
      .concat([
        { type: "USER_INPUT", content: "go" },
        { type: "PLANNER_RESPONSE", content: "Done.\n\nNext: run it" },
      ])
      .map((line) => JSON.stringify(line))
      .join("\n"),
  );
  const plan = "/work/demo/.agents/state/plans/demo.md";
  box.send(
    box.call("PostToolUse", {
      toolCall: { name: "write_to_file", args: { TargetFile: plan } },
    }),
  );
  box.send(box.call("Stop", { fullyIdle: true }));
  assert.equal(box.pointer(id).next, "run it");
  assert.equal(box.pointer(id).topics[0].plan, plan);
  assert.equal(json(join(box.agents, `${id}__lead.say.json`)).kind, "reply");
});

test("a read binds the plan the lead opens", () => {
  const box = agy();
  box.send(
    box.call("PostToolUse", {
      toolCall: {
        name: "view_file",
        args: { AbsolutePath: "/work/demo/.claude/plans/seen.md" },
      },
    }),
  );
  assert.equal(box.pointer(conversation(1)).topics[0].topic, "seen");
});

const input = (content) => ({ type: "USER_INPUT", content });
const answer = { type: "PLANNER_RESPONSE", content: "x" };
const notice = { type: "SYSTEM_MESSAGE", content: "done" };
const long = { type: "PLANNER_RESPONSE", content: "y".repeat(600 * 1024) };

const by = (source) => ({ ...input("go"), source });
const tagged = "<USER_REQUEST>\ngo\n</USER_REQUEST>\n<META>x</META>";

const [APPROVES, VIEW, QUIET] = ["approves", "view only", "silent"];

const views = [
  ["a chat's first prompt", 1, [], APPROVES],
  ["a chat's first prompt with no transcript", 1, null, APPROVES],
  ["a later typed prompt", 5, [input("go")], APPROVES],
  ["a prompt not yet in the transcript", 5, [input("a"), answer], VIEW],
  ["a later prompt with no transcript", 5, null, VIEW],
  ["a transcript that cannot be read", 5, "{broken", VIEW],
  ["one record longer than the tail", 5, [input("go"), long], VIEW],
  ["no step count and no transcript", undefined, null, VIEW],
  ["a wake-up or the same text again", 5, [input("go"), answer], QUIET],
  ["a wake-up after a notice", 5, [input("go"), notice], QUIET],
  ["a turn longer than the tail", 5, [input("go"), long, answer], QUIET],
  ["a new word inside an older one", 5, [input("reach the goal")], VIEW],
  ["a new word an older line has", 5, [input("the go plan"), answer], VIEW],
  ["a typed line in the request tags", 5, [input(tagged)], APPROVES],
  ["a line marked as typed", 5, [by("USER_EXPLICIT")], APPROVES],
  ["a line the system wrote", 5, [by("SYSTEM")], QUIET],
  [
    "a system line after an answer",
    5,
    [input("go"), answer, by("SYSTEM")],
    QUIET,
  ],
];

const lineText = (lines) =>
  typeof lines === "string"
    ? lines
    : lines.map((line) => JSON.stringify(line)).join("\n");

for (const [name, steps, lines, outcome] of views)
  test(`${name}: ${outcome}`, () => {
    const box = agy();
    plant(join(box.mod, MODEL_FILE), APP_MODELS.both);
    box.plantUi({ view: "progress" });
    const id = conversation(1);
    if (lines) plant(logFile(box.home, id), lineText(lines));
    const plan = "/work/demo/.claude/plans/draft.md";
    box.send(
      box.call("PostToolUse", {
        toolCall: { name: "write_to_file", args: { TargetFile: plan } },
      }),
    );
    const output = box.send(
      box.call("PreInvocation", {
        invocationNum: 0,
        initialNumSteps: steps,
        lastUserInput: "go",
      }),
    );
    assert.equal(Boolean(box.pointer(id).approved), outcome === APPROVES);
    if (outcome === QUIET) return assert.equal(output, NEUTRAL);
    assert.match(
      JSON.parse(output).injectSteps[0].ephemeralMessage,
      /^PokeCode Progress view: (shown|hidden)$/,
    );
  });

const commands = [
  [
    "a failed exit code",
    { result: "Command exited with code 3.\n" },
    "gateFail",
  ],
  ["a tool error", { error: "boom", result: "" }, "gateFail"],
  ["a clean run", { result: "Command exited with code 0.\n" }, "gatePass"],
];

for (const [name, fields, cue] of commands)
  test(`${name} cues ${cue}`, () => {
    const box = agy();
    box.send(
      box.call("PostToolUse", {
        ...fields,
        toolCall: { name: "run_command", args: { CommandLine: "pnpm test" } },
      }),
    );
    assert.deepEqual(cueNames(box), [cue]);
  });

test("a stopped turn with an error cues a failure", () => {
  const box = agy();
  box.send(box.call("Stop", { fullyIdle: true, error: "quota" }));
  assert.equal(cueNames(box).length, 1);
});

test("secrets in replies, roles and commands are hidden", () => {
  const box = agy();
  const id = conversation(1);
  plant(
    logFile(box.home, id),
    JSON.stringify({
      type: "PLANNER_RESPONSE",
      content: `password: ${SECRET}\nNext: password: ${SECRET}`,
    }),
  );
  box.send(
    box.call("PostToolUse", {
      result: `"conversationId": "${HELPER}"`,
      toolCall: {
        name: "invoke_subagent",
        args: { TypeName: "probe", Role: `password: ${SECRET}` },
      },
    }),
  );
  box.send(box.call("Stop", { fullyIdle: true }));
  const all = JSON.stringify(box.records());
  assert.match(all, /redacted/);
  assert.doesNotMatch(all, /hunter2/);
});

test("the terminal record names the agy process", () => {
  const box = agy();
  box.send(box.call("SessionStart"));
  assert.deepEqual(json(terminalOf(box)), {
    v: 1,
    session: conversation(1),
    pid: AGY_PID,
    cwd: "/work/demo",
    transcript: logFile(box.home, conversation(1)),
    at: json(terminalOf(box)).at,
    harness: "antigravity",
  });
});

const refreshes = [
  ["within a minute", 30_000, true, 1],
  ["after a minute", 61_000, true, 2],
  ["when the known process is gone", 1000, false, 2],
];

for (const [name, offset, alive, looks] of refreshes)
  test(`the process list is read again ${name}: ${looks}`, () => {
    const box = agy({ alive });
    box.send(box.call("SessionStart"));
    box.clock.offset = offset;
    box.send(box.call("PreInvocation", { invocationNum: 1 }));
    assert.equal(box.calls.length, looks);
  });

const lost = [
  ["within a minute", 30_000, 1],
  ["after a minute", 61_000, 2],
];

for (const [name, offset, looks] of lost)
  test(`with no agy above, the process list is read again ${name}: ${looks}`, () => {
    const box = agy({ table: "   50     1 node\n" });
    box.send(box.call("SessionStart"));
    box.clock.offset = offset;
    box.send(box.call("PreInvocation", { invocationNum: 1 }));
    assert.equal(box.calls.length, looks);
  });

const without = [
  ["no agy above the hook", { table: "   50     1 node\n" }, {}],
  ["no terminal id", { env: { HC_TERMINAL_ID: "" } }, {}],
  ["a helper's event", {}, { rootConversationId: LEAD }],
];

for (const [name, options, fields] of without)
  test(`no terminal record with ${name}`, () => {
    const box = agy(options);
    box.send(box.call("SessionStart", fields));
    assert.equal(existsSync(terminalOf(box)), false);
  });

test("a transcript outside the conversation's folder is left out", () => {
  const box = agy();
  box.send(box.call("SessionStart", { transcriptPath: "/work/x.jsonl" }));
  assert.equal(json(terminalOf(box)).transcript, null);
});

test("a linked terminals folder is not written", () => {
  const box = agy();
  const target = join(box.home, "elsewhere");
  mkdirSync(target);
  mkdirSync(box.state, { recursive: true });
  symlinkSync(target, join(box.state, "terminals"));
  box.send(box.call("SessionStart"));
  assert.deepEqual(listing(target), []);
});

test("the recorded wake-up of a background command is not a new prompt", () => {
  const box = agy();
  plant(join(box.mod, MODEL_FILE), APP_MODELS.both);
  box.transcript("P8.lead", conversation(6));
  const starts = box
    .events("P8")
    .filter((payload) => payload.hookEventName === "PreInvocation")
    .filter((payload) => payload.invocationNum === 0);
  assert.equal(box.send(starts.at(-1)), NEUTRAL);
});

test("old terminal records are pruned", () => {
  const box = agy();
  const old = join(box.state, "terminals", "gone.json");
  plant(old, {});
  box.clock.offset = 13 * 60 * 60 * 1000;
  box.send(box.call("SessionStart"));
  assert.equal(existsSync(old), false);
});

const reply = (content) =>
  JSON.stringify({ type: "PLANNER_RESPONSE", content });

test("a transcript outside the conversation's folder is not read", () => {
  const box = agy();
  const outside = plant(join(box.home, "other.jsonl"), reply("not mine"));
  box.send(box.call("Stop", { fullyIdle: true, transcriptPath: outside }));
  assert.equal(
    existsSync(join(box.agents, `${LEAD_ONE}__lead.say.json`)),
    false,
  );
});

test("a helper reads only its own transcript", () => {
  const box = agy();
  plant(logFile(box.home, LEAD), reply("the lead's words"));
  const fields = {
    rootConversationId: LEAD,
    transcriptPath: logFile(box.home, LEAD),
    fullyIdle: true,
  };
  box.send(box.call("Stop", fields, HELPER));
  assert.equal(json(helperFile(box, "done")).output, "");
  assert.equal(json(helperFile(box, "start")).transcript, undefined);
});

test("no terminal record for an empty conversation", () => {
  const box = agy();
  box.send(box.call("SessionStart", {}, ""));
  assert.equal(existsSync(terminalOf(box)), false);
});

test("a very long folder is left out of the terminal record", () => {
  const box = agy();
  box.send(box.call("SessionStart", { cwd: `/${"a".repeat(4100)}` }));
  assert.equal(json(terminalOf(box)).cwd, null);
});

const COMMAND = "node ../.claude/hooks/pokecode.mjs --harness antigravity";
const run = { type: "command", command: COMMAND };
const wirings = [
  ["direct entries", { pokecode: { Stop: [run] } }],
  ["matcher entries", { pokecode: { PreToolUse: [{ hooks: [run] }] } }],
];
const places = [
  ["the workspace", "work/.agents/hooks.json"],
  ["the user's config", ".gemini/config/hooks.json"],
];
const silent = places.flatMap(([place, file]) =>
  wirings.map(([form, settings]) => [place, file, form, settings]),
);

for (const [place, file, form, settings] of silent)
  test(`PokeCode wired in ${place} with ${form} silences Antigravity`, () => {
    const box = agy();
    plant(join(box.home, file), settings);
    const env = { MCA_WORKSPACE: join(box.home, "work") };
    const output = box.send(box.call("SessionStart"), env);
    assert.equal(output, NEUTRAL);
    assert.equal(existsSync(box.state), false);
  });

const apart = [
  [
    "Claude Code's settings",
    "work/.claude/settings.json",
    { hooks: { Stop: [{ hooks: [run] }] } },
  ],
  [
    "the plugin's own group",
    "work/.agents/hooks.json",
    {
      "mca-plugin-pokecode-agy-stop": {
        Stop: [
          {
            type: "command",
            command:
              "node ./core/bin/mca.mjs plugin-hook --plugin pokecode --hook agy-stop",
          },
        ],
      },
    },
  ],
];

for (const [name, file, settings] of apart)
  test(`Antigravity still records beside ${name}`, () => {
    const box = agy();
    plant(join(box.home, file), settings);
    box.send(box.call("SessionStart"), {
      MCA_WORKSPACE: join(box.home, "work"),
    });
    assert.ok(existsSync(terminalOf(box)));
  });

test("Claude Code still records beside an Antigravity wiring", () => {
  const box = agy();
  plant(join(box.home, "work", ".agents", "hooks.json"), {
    pokecode: { Stop: [run] },
  });
  box.run(
    { hook_event_name: "Stop", last_assistant_message: "hello" },
    { MCA_WORKSPACE: join(box.home, "work") },
  );
  assert.equal(box.say().harness, "claude");
});

const off = [
  ["no app", { app: false }],
  ["the off switch", { env: { POKECODE_SKIP: "1" } }],
];

for (const [name, options] of off)
  test(`nothing is written with ${name}`, () => {
    const box = agy(options);
    assert.equal(box.send(box.call("SessionStart")), NEUTRAL);
    assert.equal(existsSync(box.state), false);
  });

const broken = [
  ["nothing", ""],
  ["broken JSON", "{"],
  ["another shape", "[1]"],
];

for (const [name, input] of broken)
  test(`the script answers {} to ${name}`, () => {
    const box = agy();
    const result = spawnScript(box.home, "bin/antigravity-hook.mjs", { input });
    assert.deepEqual([result.status, result.stdout], [0, NEUTRAL]);
  });

const RUNNER = `const { spawnSync } = require("node:child_process");
const [script, input] = process.argv.slice(1);
spawnSync(process.execPath, [script], { input, stdio: ["pipe", "inherit", "inherit"] });`;
const PROGRAM = `const { spawnSync } = require("node:child_process");
const [runner, script, input] = process.argv.slice(1);
spawnSync(process.execPath, ["-e", runner, script, input], { stdio: "inherit" });`;

test("the script finds the agy process two levels up", async () => {
  const box = agy();
  const program = join(box.home, "agy");
  symlinkSync(process.execPath, program);
  const child = spawn(
    program,
    [
      "-e",
      PROGRAM,
      RUNNER,
      join(root, "bin", "antigravity-hook.mjs"),
      JSON.stringify(box.call("SessionStart")),
    ],
    { env: { HOME: box.home, HC_TERMINAL_ID: "t7" }, stdio: "ignore" },
  );
  await once(child, "exit");
  assert.equal(json(terminalOf(box)).pid, child.pid);
});
