import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import {
  APP_MODELS,
  MODEL_FILE,
  json,
  listing,
  plant,
  root,
  scratch,
  spawnScript,
} from "./helpers/scratch.mjs";

const manifest = json(join(root, "mca-plugin.json"));

test("the rule stays within 600 bytes", () => {
  const [rule] = manifest.contributes.rules;
  assert.ok(readFileSync(join(root, rule)).length <= 600);
});

test("only the short replies depend on the view", () => {
  const [rule] = manifest.contributes.rules;
  const [title, checklist, short, full, ...rest] = readFileSync(
    join(root, rule),
    "utf8",
  )
    .trim()
    .split("\n\n");
  assert.equal(title, "# PokeCode Progress view");
  assert.match(checklist, /^Keep `\S+CHECKLIST\.md` current at every step/);
  assert.match(checklist, /whether the view is shown or hidden,/);
  assert.doesNotMatch(checklist, /context line|in short/);
  assert.match(short, /^On a context line `PokeCode Progress view: shown`, /);
  assert.match(short, /in short: .* No tables: the view shows them\.$/);
  assert.doesNotMatch(short, /CHECKLIST|hidden/);
  assert.equal(full, "On `hidden` or no such line, report in full.");
  assert.deepEqual(rest, []);
});

const flat = (file) =>
  readFileSync(join(root, file), "utf8").replace(/\s+/g, " ");

const says = [
  ["README.md", /carry `harness: "claude"` or `harness: "antigravity"`/, true],
  ["README.md", /Antigravity is not supported/, false],
  ["README.md", /asks `\/bin\/ps`/, true],
  [
    "README.md",
    /including prompts, tool inputs, tool results and replies/,
    true,
  ],
  ["README.md", /a busy lock can delay an event by about a second/, true],
  ["README.md", /Login: user \/ password/, true],
  ["README.md", /log in with `user` \/ `password`/, true],
  ["README.md", /not yet available to everyone/, false],
  [
    "README.md",
    new RegExp("github.com/ManguitoDeveloper/pokecode-herdr"),
    true,
  ],
  ["README.md", /`\.ended`/, true],
  ["README.md", /3\.5-second limit covers reading the payload only/, true],
  ["README.md", /gives up after/, false],
  ["README.md", /lines of them/, false],
  ["README.md", /up to 7 folders above it/, true],
  ["README.md", /Links above the `pokecode` folder are followed/, true],
  ["README.md", /the value of `-p value`/, true],
  ["mca-plugin.json", /partly redacted/, true],
  ["README.md", /Pok\u00e9mon/i, false],
  ["README.md", /read your prompts and the chat's replies/, true],
  [
    "mca-plugin.json",
    /read prompts, replies and the process list.*~\/\.local\/state/,
    true,
  ],
  ["README.md", /process numbers and program paths, no arguments/, true],
];

for (const [file, pattern, present] of says)
  test(`${file} ${present ? "says" : "never says"} ${pattern}`, () => {
    assert.equal(pattern.test(flat(file)), present);
  });

const scripts = {
  claude: "bin/hook.mjs",
  antigravity: "bin/antigravity-hook.mjs",
};

test("each harness has one hook per event on its own script", () => {
  const events = manifest.contributes.hooks.map(
    (hook) => `${hook.harness} ${hook.event}`,
  );
  assert.equal(new Set(events).size, events.length);
  assert.deepEqual(manifest.harnesses, Object.keys(scripts));
  for (const hook of manifest.contributes.hooks)
    assert.equal(hook.script, scripts[hook.harness]);
});

test("the result of a launch reaches the hook", () => {
  const { matcher } = manifest.contributes.hooks.find(
    (hook) => hook.event === "PostToolUse" && hook.harness === "claude",
  );
  for (const tool of ["Agent", "Task", "TaskStop", "TaskUpdate", "TodoWrite"])
    assert.match(tool, new RegExp(`^(?:${matcher})$`));
});

const reports = [
  ["no app", { app: false }, null, 1, /not found at .*does nothing/],
  ["an app", {}, null, 0, /Progress model was not found/],
  [
    "an older app",
    {},
    APP_MODELS.claude,
    0,
    /does not read them; the view counts as hidden/,
  ],
  ["a newer app", {}, APP_MODELS.both, 0, /the installed app reads them/],
];

for (const [name, options, model, status, expected] of reports)
  test(`test and setup only look and report: ${name}`, () => {
    const box = scratch(options);
    if (model) plant(join(box.mod, MODEL_FILE), model);
    const before = listing(box.home);
    const tested = spawnScript(box.home, "bin/check.mjs");
    const setup = spawnScript(box.home, "bin/setup.mjs");
    assert.deepEqual([tested.status, setup.status], [status, 0]);
    assert.match(tested.stdout, expected);
    assert.match(setup.stdout, /Nothing to configure/);
    assert.deepEqual(listing(box.home), before);
  });

test("the report names a hook that keeps the plugin silent", () => {
  const box = scratch();
  plant(join(box.home, ".claude", "settings.json"), {
    hooks: { Stop: [{ hooks: [{ command: "node /x/pokecode.mjs" }] }] },
  });
  const { stdout } = spawnScript(box.home, "bin/check.mjs");
  assert.match(stdout, /this plugin stays silent/);
});
