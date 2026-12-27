import { describe, it, test } from "node:test";
import assert from "node:assert/strict";
import { join } from "node:path";
import { capped } from "../lib/harnesses/antigravity-caps.mjs";
import { agy, conversation, logFile } from "./helpers/antigravity.mjs";
import { json, plant } from "./helpers/scratch.mjs";
import {
  HIDDEN,
  LEAK,
  NEXT_LINES,
  ROWS,
  SECRET,
} from "./helpers/secret-forms.mjs";

const LEAD = conversation(8);
const HELPER = conversation(9);
const PLAN = "/w/.agents/state/plans/a.md";

const said = (content, extra) => ({
  type: "PLANNER_RESPONSE",
  content,
  ...extra,
});

const chat = (box, id, ...records) =>
  plant(
    logFile(box.home, id),
    records.map((record) => JSON.stringify(record)).join("\n"),
  );

const fileOf = (box, who, kind) =>
  json(join(box.agents, `${LEAD}__${who}.${kind}.json`));

const lead = (box, name, fields) => box.send(box.call(name, fields, LEAD));
const helper = (box, name, fields) =>
  box.send(box.call(name, { ...fields, rootConversationId: LEAD }, HELPER));

const writesPlan = (box) =>
  lead(box, "PostToolUse", {
    toolCall: { name: "write_to_file", args: { TargetFile: PLAN } },
  });

const stopWith = (box, value) => {
  writesPlan(box);
  chat(box, LEAD, said(value));
  lead(box, "Stop", { fullyIdle: true });
};

const reportedBy = (box, record) => {
  helper(box, "PreInvocation", { invocationNum: 0, initialNumSteps: 0 });
  chat(box, HELPER, record);
  helper(box, "Stop", { fullyIdle: true });
  return fileOf(box, HELPER, "done").output;
};

const launch = (box, args) =>
  lead(box, "PostToolUse", {
    toolCall: { name: "invoke_subagent", args },
    result: `{"conversationId": "${HELPER}"}`,
  });

const OUTPUTS = {
  reply: (box, value) => {
    stopWith(box, value);
    return fileOf(box, "lead", "say").text;
  },
  "next line": (box, value) => {
    stopWith(box, `Next: ${value}`);
    return json(join(box.state, "progress", `${LEAD}.json`)).next;
  },
  "helper reply": (box, value) => reportedBy(box, said(value)),
  "handed back report": (box, value) =>
    reportedBy(
      box,
      said("", {
        tool_calls: [{ name: "send_message", args: { Message: value } }],
      }),
    ),
  "launch role": (box, value) => {
    launch(box, { TypeName: "probe", Role: value });
    return fileOf(box, "lead", "say").text;
  },
};

const CASES = [
  ...Object.keys(OUTPUTS).flatMap((output) =>
    HIDDEN.map((value) => [output, value]),
  ),
  ...["reply", "helper reply"].flatMap((output) =>
    [...ROWS, ...NEXT_LINES].map((value) => [output, value]),
  ),
];

for (const [output, value] of CASES)
  test(`Antigravity ${output} hides ${value}`, () => {
    const stored = OUTPUTS[output](agy(), value);
    assert.match(stored, /\[redacted\]/);
    assert.doesNotMatch(stored, LEAK);
  });

const long = `Start of it.\n${"filler words here\n".repeat(3000)}Next: read the end`;

test("a long reply still gives its start and its Next line", () => {
  const box = agy();
  stopWith(box, long);
  assert.ok(fileOf(box, "lead", "say").text.startsWith("Start of it."));
  const pointer = json(join(box.state, "progress", `${LEAD}.json`));
  assert.equal(pointer.next, "read the end");
});

test("a long typed approval is still taken", () => {
  const box = agy();
  writesPlan(box);
  lead(box, "PreInvocation", {
    invocationNum: 0,
    initialNumSteps: 1,
    lastUserInput: `approved ${"x".repeat(5000)}`,
  });
  const pointer = json(join(box.state, "progress", `${LEAD}.json`));
  assert.equal(pointer.approved.via, "chat");
});

const FIELDS = [
  ["a content", { content: ["a-".repeat(500)] }],
  ["a content object", { content: { text: "a-".repeat(500) } }],
];

for (const [name, record] of FIELDS)
  test(`${name} that is not a string is dropped`, () => {
    assert.equal(reportedBy(agy(), said(record.content)), "");
  });

const filler = (size) => "word ".repeat(size / 5);

const CUTS = [
  ["a long line", `${"a".repeat(1990)} ${SECRET}`],
  ["the first half", `${"word\n".repeat(1999)}go ${SECRET}\n${filler(20_000)}`],
  [
    "the second half",
    `${filler(20_000)} password: ${SECRET}${" x".repeat(4996)}`,
  ],
];

describe("an Antigravity length cut leaves no part of a secret", () => {
  for (const [name, text] of CUTS) {
    it(`at ${name}`, () => assert.doesNotMatch(capped(text), /hunt|Pr0d/));
  }

  it("keeps the end of a long reply that has no line break", () => {
    assert.ok(
      capped(`${"word ".repeat(9000)}read the end`).endsWith("read the end"),
    );
    assert.ok(
      capped(`${"word ".repeat(9000)}read the end\n`).includes("read the end"),
    );
  });

  const BEFORE_CUT = [
    "password:",
    "Bearer",
    'password: "correct horse',
    "-----BEGIN PRIVATE KEY-----",
  ];
  for (const label of BEFORE_CUT) {
    it(`hides a value whose ${label} falls before the kept end`, () => {
      for (let after = 1900; after <= 2100; after += 7) {
        const text = `${"word ".repeat(5000)}${label} ${SECRET} ${"x ".repeat(after / 2)}`;
        assert.doesNotMatch(capped(text), /hunt|Pr0d/, `${after}`);
      }
    });
  }

  const SPLIT = [
    ["a label and its value", `password: ${SECRET}`],
    ["a quoted value", `password: "correct horse ${SECRET}"`],
    ["a bearer value", `send Bearer ${SECRET}`],
    ["a value on the next line", `password:\n${SECRET}\n`],
    ["a named pair", `{"name":"DB_PASSWORD","value":"${SECRET}"}`],
  ];
  for (const [name, secret] of SPLIT) {
    it(`hides ${name} wherever the kept end starts`, () => {
      for (let after = 9920; after <= 10_080; after += 1) {
        const text = `${"word ".repeat(5000)}${secret} ${"x\n".repeat(after / 2)}`;
        assert.doesNotMatch(capped(text), /hunt|Pr0d/, `${after}`);
      }
    });

    it(`hides ${name} on a last line with no break after it`, () => {
      for (let after = 0; after <= 2100; after += 7) {
        const text = `${"word ".repeat(5000)}${secret} ${"x ".repeat(after / 2)}`;
        assert.doesNotMatch(capped(text), /hunt|Pr0d/, `${after}`);
      }
    });
  }

  it("shows nothing when the whole kept end folds into one hidden block", () => {
    const block = `password: \`\`\`\n${"line\n".repeat(200)}${SECRET}\n\`\`\``;
    assert.doesNotMatch(capped(`${"word ".repeat(5000)}${block}`), /hunt|Pr0d/);
  });

  it("keeps the short lines after one very long line", () => {
    const text = `${"word ".repeat(9000)}\nNext: read the end`;
    assert.ok(capped(text).endsWith("\nNext: read the end"));
  });

  it("keeps the whole lines at the end of a long reply", () => {
    assert.ok(
      capped(`${"word\n".repeat(9000)}Next: read the end`).endsWith(
        "Next: read the end",
      ),
    );
  });
});
