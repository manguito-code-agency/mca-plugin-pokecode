import { test } from "node:test";
import assert from "node:assert/strict";
import { assistant, scratch, text } from "./helpers/scratch.mjs";

const bubble = (name, input, records = null) => {
  const box = scratch();
  box.begin(
    "a1",
    records ? { agent_transcript_path: box.transcript(records) } : {},
  );
  box.clock.offset = 20_000;
  box.tool(name, input);
  return box.say("a1").text;
};

const read = (path) => ["Read", { file_path: path }];
const bash = (command, description) => ["Bash", { command, description }];

const lines = [
  [...read("/a/b/sample.js"), "Studying the sample file"],
  ["Edit", { file_path: "/a/b/hook.mjs" }, "Changing the hook file"],
  ["NotebookEdit", { notebook_path: "/a/n.ipynb" }, "Changing the n file"],
  ["Grep", { pattern: "secretThing" }, "Looking through the code"],
  ["WebSearch", { query: "x" }, "Looking things up online"],
  ["TodoWrite", {}, "Working on it"],
  ["constructor", {}, "Working on it"],
  [...read("/a/API_KEY=hunter2"), "Working on it"],
  [...read("/a/tests/x.js"), "Studying the tests"],
  [...read("/a/src/pages/Home.tsx"), "Studying a screen"],
  [...read("/a/package.json"), "Studying the project settings"],
  [...read("/a/db/schema.sql"), "Studying the database"],
  [...read("/w/.agents/state/plans/x.md"), "Studying the plan"],
  [...read("/w/.agents/state/human-plan/x/a.md"), "Studying the plan summary"],
  [...read("/w/.claude/agents/x.md"), "Studying a helper's instructions"],
  [...read("/a/shot-3.png"), "Looking at a screenshot"],
  [...read("/a/before.jpg"), "Comparing before and after pictures"],
  [...read("/a/logo.svg"), "Looking at the pictures"],
  [...bash("ls", "List the source folder"), "Listing the source folder"],
  [
    ...bash("x", "Run sed to replace the old image path"),
    "Replacing the old image path",
  ],
  [...bash("x", "Update the image path using sed"), "Updating the image path"],
  [...bash("pnpm lint", "Check"), "Checking the work for mistakes"],
  [...bash("sleep 3", "the file"), "Working on it"],
  [...bash("node --test x"), "Running the tests"],
  [...bash("pnpm exec tsc --noEmit"), "Checking the work for mistakes"],
  [...bash("pnpm build"), "Building the project"],
  [...bash("python3 build_map.py"), "Building the map"],
  [...bash("python3 general.py"), "Running the general script"],
  [...bash("grep -rn foo src/"), "Looking through the code"],
  [...bash("sed -i x /a/logo.svg"), "Changing the logo file"],
  [...bash("echo hi > notes/plan.txt"), "Changing the plan file"],
  [...bash("rm -rf build"), "Tidying up the files"],
  [...bash("git status"), "Checking the change history"],
  [...bash("curl -s https://example.com"), "Looking things up online"],
  [...bash("open /a/shot-3.png"), "Looking at a screenshot"],
  [...bash("python3 - <<'EOF'\nprint(1)\nEOF"), "Working on it"],
];

for (const [name, input, expected] of lines)
  test(`progress line: ${name} ${JSON.stringify(input)}`, () => {
    assert.equal(bubble(name, input), expected);
  });

const leaky = [
  "Run `sed -n 1,5p /a/b.js` and grep for foo",
  "cat /etc/hosts | head",
  "Run pnpm install --frozen-lockfile in /x",
  "Replace TOKEN=abc123 in .env.local with sed",
  'echo "done" && ls -la',
];

for (const description of leaky)
  test(`never leaks from ${JSON.stringify(description)}`, () => {
    const line = bubble("Bash", { description, command: "sleep 1" });
    assert.doesNotMatch(line, /\/|abc123|\b(sed|grep|cat|pnpm|ls)\b/);
  });

const stamped = (offset, ...content) => ({
  ...assistant(...content),
  timestamp: new Date(Date.now() + offset).toISOString(),
});
const narrated = [
  ["a fresh sentence", 0, "Checking the results", "Checking the results"],
  [
    "markdown",
    0,
    "**Reading** the `a.js` file to see it.",
    "Reading the file to see it",
  ],
  ["a command name", 0, "I will run sed on it", "Studying the one file"],
  ["one word", 0, "Done", "Studying the one file"],
  ["old text", -30_000, "Checking the results", "Studying the one file"],
];

for (const [name, offset, value, expected] of narrated)
  test(`narration: ${name}`, () => {
    const records = [stamped(offset + 30_000, text(value))];
    const box = scratch();
    box.begin("a1", { agent_transcript_path: box.transcript(records) });
    box.clock.offset = 20_000;
    box.tool("Read", { file_path: "/a/one.js" });
    assert.equal(box.say("a1").text, expected);
  });

test("a progress line is written at most every 15 seconds", () => {
  const box = scratch();
  box.begin();
  box.tool("Read", { file_path: "/a/one.js" });
  assert.equal(box.say("a1").text, "On it!");
  box.clock.offset = 16_000;
  box.tool("Read", { file_path: "/a/one.js" });
  assert.equal(box.say("a1").text, "Studying the one file");
});
