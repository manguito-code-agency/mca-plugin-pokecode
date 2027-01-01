import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync, statSync } from "node:fs";
import { join } from "node:path";
import { agy, conversation } from "./helpers/antigravity.mjs";
import {
  ALPHA,
  ALPHA_PLAN,
  BETA,
  OTHER,
  PLAN,
  checklistIn,
  made,
  planIn,
  read,
  shell,
  topicsOf,
  workspace,
  write,
} from "./helpers/chat.mjs";
import { SESSION, listing, plant, scratch } from "./helpers/scratch.mjs";

const ORDERS = [
  [
    "a later read stays behind a written topic",
    [
      [write, PLAN],
      [read, OTHER],
    ],
    [
      ["alpha", "write"],
      ["beta", "read"],
    ],
  ],
  [
    "a write goes ahead of a read",
    [
      [read, OTHER],
      [write, PLAN],
    ],
    [
      ["alpha", "write"],
      ["beta", "read"],
    ],
  ],
  [
    "reading what was written keeps it written",
    [
      [write, PLAN],
      [read, PLAN],
    ],
    [["alpha", "write"]],
  ],
  [
    "writing what was read marks it written",
    [
      [read, PLAN],
      [write, PLAN],
    ],
    [["alpha", "write"]],
  ],
  [
    "reading an older written topic does not reorder",
    [
      [write, OTHER],
      [write, PLAN],
      [read, OTHER],
    ],
    [
      ["alpha", "write"],
      ["beta", "write"],
    ],
  ],
  [
    "the latest read leads the read ones",
    [
      [write, PLAN],
      [read, OTHER],
      [read, planIn("/w", "gamma")],
    ],
    [
      ["alpha", "write"],
      ["gamma", "read"],
      ["beta", "read"],
    ],
  ],
  [
    "a read of the same name elsewhere leaves the written one",
    [
      [write, PLAN],
      [read, planIn("/x", "alpha")],
    ],
    [["alpha", "write"]],
  ],
];

for (const [name, steps, expected] of ORDERS)
  test(name, () => {
    const box = scratch();
    for (const [act, path] of steps) act(box, path);
    assert.deepEqual(topicsOf(box), expected);
  });

test("reading the checklist of a written plan adds its path", () => {
  const box = scratch();
  write(box, PLAN);
  read(box, checklistIn("/w", "alpha"));
  const [topic] = box.pointer().topics;
  assert.deepEqual(
    [topic.plan, topic.checklist, topic.by],
    [PLAN, checklistIn("/w", "alpha"), "write"],
  );
});

const EDITS = [
  ["a relative path", () => `sed -i '' s/a/b/ ${ALPHA}`],
  ["a full path", (box) => `echo x >>${join(workspace(box), ALPHA)}`],
  ["a quoted path", (box) => `tee "${join(workspace(box), ALPHA)}" < /tmp/a`],
  [
    "a quoted path with a space",
    (box) => {
      made(box, `My Repo/${ALPHA}`);
      return `echo x >> "My Repo/${ALPHA}"`;
    },
    "My Repo/",
  ],
  [
    "a heredoc script",
    () => `python3 - <<'EOF'\nopen("${ALPHA}", "w").write("y")\nEOF`,
  ],
];

for (const [name, command, folder = ""] of EDITS)
  test(`a shell edit with ${name} binds`, () => {
    const box = scratch();
    made(box, ALPHA);
    const path = join(workspace(box), folder, ALPHA);
    shell(box, command(box));
    assert.deepEqual(topicsOf(box), [["alpha", "write"]]);
    assert.equal(box.pointer().topics[0].checklist, path);
  });

test("a shell edit after cd binds, and takes plan and checklist", () => {
  const box = scratch();
  const plan = made(box, `child/${ALPHA_PLAN}`);
  const checklist = made(box, `child/${ALPHA}`);
  shell(box, `cd child && touch ${ALPHA_PLAN} ${ALPHA}`);
  const [topic] = box.pointer().topics;
  assert.deepEqual([topic.plan, topic.checklist], [plan, checklist]);
});

test("a failed shell command that edited binds", () => {
  const box = scratch();
  made(box, ALPHA);
  box.event("PostToolUseFailure", {
    tool_name: "Bash",
    tool_input: { command: `echo x >> ${ALPHA}; false` },
    cwd: workspace(box),
  });
  assert.deepEqual(topicsOf(box), [["alpha", "write"]]);
});

const SKIPPED = [
  ["names two topics", `cp ${ALPHA_PLAN} ${BETA}`, 0],
  ["names a file that did not change", `touch ${ALPHA_PLAN}`, 60_000],
  ["names a file that is not there", "touch .agents/state/plans/gone.md", 0],
  ["names no plan", "pnpm test", 0],
];

for (const [name, command, age] of SKIPPED)
  test(`a shell command that ${name} binds nothing`, () => {
    const box = scratch();
    made(box, ALPHA_PLAN, age);
    made(box, BETA, age);
    shell(box, command);
    assert.deepEqual(box.pointer().topics, []);
  });

test("a shell command's text reaches no file", () => {
  const box = scratch();
  made(box, ALPHA);
  const command = `echo zebra-marker-91 >> ${ALPHA} # zebra-marker-92`;
  const fields = { tool_name: "Bash", tool_input: { command } };
  box.event("PreToolUse", { ...fields, cwd: workspace(box) });
  shell(box, command);
  assert.deepEqual(topicsOf(box), [["alpha", "write"]]);
  const stored = listing(box.state)
    .map((name) => join(box.state, name))
    .filter((path) => statSync(path).isFile());
  assert.ok(stored.length > 0);
  for (const path of stored)
    assert.doesNotMatch(readFileSync(path, "utf8"), /zebra/, path);
});

test("a helper's read still binds nothing", () => {
  const box = scratch();
  box.begin();
  box.tool("Read", { file_path: PLAN });
  assert.deepEqual(box.pointer().topics, []);
});

const OLD = {
  v: 1,
  session: SESSION,
  terminal: "t7",
  cwd: "/w",
  updated: 1,
  topics: [{ topic: "alpha", checklist: null, plan: PLAN, at: 1 }],
  approved: null,
  tasks: [],
  next: null,
};

test("a record from an older plugin still works", () => {
  const box = scratch();
  plant(join(box.state, "progress", `${SESSION}.json`), OLD);
  read(box, OTHER);
  assert.deepEqual(topicsOf(box), [
    ["beta", "read"],
    ["alpha", undefined],
  ]);
  assert.equal(typeof box.pointer().seen, "number");
  write(box, PLAN);
  assert.deepEqual(topicsOf(box), [
    ["alpha", "write"],
    ["beta", "read"],
  ]);
});

test("Antigravity writes the record and binds a shell edit", () => {
  const box = agy();
  const id = conversation(1);
  const cwd = workspace(box);
  box.send(box.call("SessionStart", { cwd }));
  assert.deepEqual(box.pointer(id).topics, []);
  assert.equal(typeof box.pointer(id).seen, "number");
  const path = made(box, ALPHA);
  const toolCall = {
    name: "run_command",
    args: { CommandLine: `echo x >> ${ALPHA}` },
  };
  box.send(box.call("PostToolUse", { cwd, toolCall }));
  const [topic] = box.pointer(id).topics;
  assert.deepEqual([topic.checklist, topic.by], [path, "write"]);
});
