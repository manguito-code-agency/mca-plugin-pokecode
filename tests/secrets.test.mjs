import { test } from "node:test";
import assert from "node:assert/strict";
import { join } from "node:path";
import { commandSegments } from "../lib/cues.mjs";
import {
  SESSION,
  assistant,
  plant,
  scratch,
  text,
} from "./helpers/scratch.mjs";
import {
  HIDDEN,
  LEAK,
  NEXT_LINES,
  ROWS,
  SECRET,
} from "./helpers/secret-forms.mjs";

const PLAN = "/w/.agents/state/plans/a.md";

const OUTPUTS = {
  reply: (box, value) => {
    box.stop(value);
    return box.say().text;
  },
  "helper report": (box, value) => {
    box.begin();
    box.finish("a1", { last_assistant_message: value });
    return box.done().output;
  },
  "next line": (box, value) => {
    box.post("Write", { file_path: PLAN });
    box.stop(`Next: ${value}`);
    return box.pointer().next;
  },
};

const cases = [
  ...Object.keys(OUTPUTS).flatMap((output) =>
    HIDDEN.map((value) => [output, value]),
  ),
  ...["reply", "helper report"].flatMap((output) =>
    [...ROWS, ...NEXT_LINES].map((value) => [output, value]),
  ),
];

for (const [output, value] of cases)
  test(`${output} hides ${value}`, () => {
    const stored = OUTPUTS[output](scratch(), value);
    assert.match(stored, /\[redacted\]/);
    assert.doesNotMatch(stored, LEAK);
  });

const toolSays = (box, value, tool, input) => {
  const record = {
    ...assistant(text(value)),
    timestamp: new Date(Date.now() + 60_000).toISOString(),
  };
  box.begin("a1", { agent_transcript_path: box.transcript([record]) });
  box.clock.offset = 20_000;
  box.tool(tool, input);
  assert.equal(box.say("a1").kind, "progress");
  return box.say("a1").text;
};

const PROGRESS_OUTPUTS = {
  narration: (box, value) =>
    toolSays(box, value, "Read", { file_path: "/a/one.js" }),
  "shell description": (box, value) =>
    toolSays(box, "Done", "Bash", { description: value, command: "sleep 1" }),
};

const SPANS = [
  [
    "narration",
    `The \`password\`: ${SECRET} was set`,
    "The password: [redacted] was set",
  ],
  [
    "narration",
    `The \`API_KEY\` = ${SECRET} was set`,
    "The API_KEY = [redacted] was set",
  ],
  [
    "shell description",
    `Set the \`password\`: ${SECRET}`,
    "Setting the password: [redacted]",
  ],
  [
    "shell description",
    `Set the \`API_KEY\` = ${SECRET}`,
    "Setting the API_KEY = [redacted]",
  ],
];

for (const [output, value, expected] of SPANS)
  test(`${output} hides ${value}`, () => {
    assert.equal(PROGRESS_OUTPUTS[output](scratch(), value), expected);
  });

const LEAD_INS = [
  ["narration", `Export \`DB_PASSWORD=\` ${SECRET} now`],
  ["narration", `Set \`password is\` ${SECRET} now`],
  ["shell description", `Export \`DB_PASSWORD=\` ${SECRET} now`],
  ["shell description", `Set \`password is\` ${SECRET} now`],
];

for (const [output, value] of LEAD_INS)
  test(`${output} hides ${value}`, () => {
    const line = PROGRESS_OUTPUTS[output](scratch(), value);
    assert.match(line, /\[redacted\]/);
    assert.doesNotMatch(line, LEAK);
  });

const CUTS = [
  ["the line limit", `echo ${"a".repeat(4990)} ${SECRET}`],
  ["the command limit", `${"true\n".repeat(3999)} ${SECRET}`],
];

for (const [name, command] of CUTS)
  test(`a cut at ${name} leaves no part of a token`, () => {
    assert.doesNotMatch(commandSegments(command).join("\n"), /hunt/);
  });

const LONG_ID = `tok-${"ab12".repeat(8)}`;

test("labels from a repo file are hidden too", () => {
  const box = scratch();
  const cwd = join(box.home, "ws");
  plant(
    join(cwd, ".claude", "agents", "planner.md"),
    `---\nmodel: ${LONG_ID}\neffort: password=abc\n---\n`,
  );
  box.begin("a1", { cwd });
  assert.doesNotMatch(JSON.stringify(box.start()), /ab12ab12|abc/);
});

test("secret-shaped task ids are hidden and stay apart", () => {
  const box = scratch();
  for (const id of [`${LONG_ID}a`, `${LONG_ID}b`])
    box.event("TaskCreated", { task_id: id, task_subject: "x" });
  const ids = box.pointer().tasks.map((task) => task.id);
  assert.equal(new Set(ids).size, 2);
  assert.doesNotMatch(ids.join(" "), /ab12ab12/);
});

test("the sound event carries the recorded id, not the raw one", () => {
  const box = scratch();
  box.begin("a1");
  box.post("TaskStop", { task_id: `a1${"!".repeat(3000)}` });
  assert.equal(box.cues().at(-1).agent, "a1");
});

const folders = [
  ["a long working folder is ignored", `/${"a".repeat(4096)}`, null],
  ["a normal working folder is kept", "/work", "/work"],
];

for (const [name, cwd, expected] of folders)
  test(name, () => {
    const box = scratch();
    box.run({
      hook_event_name: "Stop",
      session_id: SESSION,
      last_assistant_message: "hi",
      cwd,
    });
    assert.equal(box.say().cwd, expected);
  });

test("a fence under a password name is hidden", () => {
  const box = scratch();
  box.stop(`password:\n\`\`\`\nfirst\n${SECRET}\n\`\`\``);
  assert.equal(box.say().text, "password: [redacted]");
});
