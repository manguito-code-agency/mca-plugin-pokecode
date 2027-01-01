import { test } from "node:test";
import assert from "node:assert/strict";
import { existsSync, mkdirSync, symlinkSync } from "node:fs";
import { join } from "node:path";
import { scratch } from "./helpers/scratch.mjs";

const planOf = (root) => `${root}/plans/alpha.md`;
const checklistOf = (root) => `${root}/human-plan/alpha/CHECKLIST.md`;

const written = (paths, box = scratch()) => {
  for (const path of paths) box.post("Write", { file_path: path });
  return box;
};

const boundOf = (box) =>
  box
    .pointer()
    .topics.map(({ topic, checklist, plan }) => ({ topic, checklist, plan }));

const CLAUDE = "/w/.claude";
const KIT = "/w/.agents/state";

const PAIRS = [
  ["both kit files", KIT],
  ["both .claude files", CLAUDE],
];

for (const [name, root] of PAIRS)
  test(`pairs ${name}`, () => {
    const box = written([planOf(root), checklistOf(root)]);
    assert.deepEqual(boundOf(box), [
      { topic: "alpha", checklist: checklistOf(root), plan: planOf(root) },
    ]);
  });

const SWITCHES = [
  ["to the kit", CLAUDE, KIT],
  ["to .claude", KIT, CLAUDE],
  ["to another project", "/w/a/.claude", "/w/b/.claude"],
  [
    "to a folder whose name starts the same",
    "/w/app/.claude",
    "/w/app2/.claude",
  ],
  [
    "to a folder whose name is a shorter start",
    "/w/app2/.claude",
    "/w/app/.claude",
  ],
];

for (const [name, from, to] of SWITCHES)
  test(`switches ${name} without keeping the other folder's file`, () => {
    const box = written([planOf(from), checklistOf(from), planOf(to)]);
    assert.deepEqual(boundOf(box), [
      { topic: "alpha", checklist: null, plan: planOf(to) },
    ]);
  });

const linked = (project, box) => {
  const link = join(box.home, "link");
  symlinkSync(project, link);
  return link;
};

const SAME_FOLDER = [
  ["a doubled slash", (project) => `${project}/`],
  ["a link to the same folder", linked],
  ["other letter case", (project) => project.replace(/proj$/, "PROJ")],
];

for (const [name, spell] of SAME_FOLDER)
  test(`pairs one project spelled with ${name}`, (t) => {
    const box = scratch();
    const project = join(box.home, "proj");
    mkdirSync(join(project, ".claude"), { recursive: true });
    const other = spell(project, box);
    if (!existsSync(other)) return t.skip("this disk tells letter case apart");
    const plan = planOf(`${project}/.claude`);
    written([plan, checklistOf(`${other}/.claude`)], box);
    const [topic] = boundOf(box);
    assert.equal(topic.plan, plan);
    assert.ok(topic.checklist.endsWith("/CHECKLIST.md"));
  });

test("a kit checklist the lead reads is bound", () => {
  const box = scratch();
  box.event("PreToolUse", {
    tool_name: "Read",
    tool_input: { file_path: checklistOf(KIT) },
  });
  assert.equal(box.pointer().topics[0].checklist, checklistOf(KIT));
});

test("approval goes to the first topic that has a plan", () => {
  const box = written([planOf(KIT), `${KIT}/human-plan/beta/CHECKLIST.md`]);
  box.event("UserPromptSubmit", { prompt: "go" });
  assert.equal(box.pointer().approved?.plan, planOf(KIT));
});

const checklistBeta = `${KIT}/human-plan/beta/CHECKLIST.md`;
const planBeta = `${KIT}/plans/beta.md`;
const WHICH_PLAN = [
  ["marks no read plan beside a written topic", [checklistBeta], undefined],
  ["takes a written plan over a read one", [planBeta], planBeta],
  ["takes a read plan when nothing was written", [], planOf(KIT)],
];

for (const [name, writes, expected] of WHICH_PLAN)
  test(`approval ${name}`, () => {
    const box = written(writes);
    box.event("PreToolUse", {
      tool_name: "Read",
      tool_input: { file_path: planOf(KIT) },
    });
    box.event("UserPromptSubmit", { prompt: "go ahead" });
    assert.equal(box.pointer().approved?.plan, expected);
  });

test("a read past the topic limit leaves the record alone", () => {
  const names = ["a", "b", "c", "d", "e"];
  const box = written(names.map((name) => `${KIT}/plans/${name}.md`));
  const before = box.pointer();
  box.clock.offset = 5000;
  box.event("PreToolUse", {
    tool_name: "Read",
    tool_input: { file_path: planOf(KIT) },
  });
  assert.deepEqual(box.pointer(), before);
});

const REPLIES = [
  ["go", true],
  ["Ok, approved.", true],
  ["aprobado: dale", true],
  ["apruebo", true],
  ["goño", false],
  ["goé", false],
  ["gon\u0303o", false],
  ["aprobadoó", false],
  ["approvedñ", false],
  ["going on", false],
  ["go!", true],
  ["approved, but not the last step", false],
  ["approved? not yet", false],
  ["aprobado no, espera", false],
  ["approved yet?", false],
  ["approved. No rush", true],
  ["go ahead?", false],
  ["go-to-market notes", false],
  ["go back, I do not like it", false],
  ["Go through the list and tell me what is wrong", false],
  [
    "<pasted_content>approved by the vendor</pasted_content> what does this mean?",
    false,
  ],
  ["approved\n<pasted_content>no</pasted_content>", true],
  [
    "<pasted_content>approved</pasted_content><pasted_content>x</pasted_content>",
    false,
  ],
  ["see <pasted_content>approved", false],
  ["<pasted_content>approved</pasted_content>", false],
  ["<pasted_content>a </pasted_content> approved </pasted_content>", false],
  [
    "<pasted_content>a </pasted_content> approved </pasted_content> what is this?",
    false,
  ],
  [
    `<pasted_content></pasted_content> approved. ${"x ".repeat(10_000)}</pasted_content>`,
    false,
  ],
  [
    "approved <pasted_content>a</pasted_content> but wait <pasted_content>b</pasted_content>",
    false,
  ],
  [
    "<pasted_content>a</pasted_content> approved <pasted_content>b</pasted_content>",
    false,
  ],
  [
    "approved <pasted_content>a</pasted_content> <pasted_content>b</pasted_content>",
    true,
  ],
  ["<pasted_content>a</pasted_content> approved", true],
  ...[
    "wait",
    "never",
    "nothing",
    "don't",
    "don’t",
    "except",
    "until",
    "only",
    "cancel",
    "later",
    "pero",
    "espera",
    "cuando",
    "todavía",
    "nunca",
  ].map((word) => [`approved, ${word} this`, false]),
];

for (const [prompt, expected] of REPLIES)
  test(`${expected ? "takes" : "ignores"} ${JSON.stringify(prompt)}`, () => {
    const box = written([planOf(CLAUDE)]);
    box.event("UserPromptSubmit", { prompt });
    assert.equal(Boolean(box.pointer().approved), expected);
    assert.equal(JSON.stringify(box.pointer()).includes("pasted"), false);
  });
