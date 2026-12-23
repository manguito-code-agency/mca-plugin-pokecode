import { test } from "node:test";
import assert from "node:assert/strict";
import {
  bashCue,
  commandSegments,
  gateOf,
  helperCue,
  sessionCue,
} from "../lib/cues.mjs";
import { scratch } from "./helpers/scratch.mjs";

const report = (gate) => `Built it\nGate: ${gate}\n1. Files\nNext: review`;

const gates = [
  [report("`a → pass`"), 1, 0],
  [report("`a -> pass`; `b -> fail at x`"), 1, 1],
  [report("n/a (plans only)"), 0, 0],
  ["Gate: a → pass\n\nnotes b → fail", 1, 0],
  [undefined, 0, 0],
];

for (const [input, pass, fail] of gates)
  test(`gate of ${JSON.stringify(input)}`, () => {
    assert.deepEqual(gateOf(input), { pass, fail });
  });

const helpers = [
  [{ report: report("a → fail"), stopped: true }, "agentFail"],
  [{ report: "Done\n**Blocked:** need a key" }, "agentFail"],
  [{ report: "Blocked: x\nNext: y" }, "agentDone"],
  [{ report: report("a → fail"), last: true, wave: 2 }, "gateFail"],
  [{ report: report("a → pass"), last: true, wave: 2 }, "allDone"],
  [{ report: report("a → pass"), last: true, wave: 1 }, "gatePass"],
  [{ report: undefined }, "agentDone"],
];

for (const [input, expected] of helpers)
  test(`helper cue ${expected} for ${JSON.stringify(input)}`, () => {
    assert.equal(helperCue(input), expected);
  });

const commands = [
  ['git commit -m "x"', true, {}, "commit"],
  ["git -C ../x commit -m y", true, {}, "commit"],
  ["git commit -m \"$(cat <<'EOF'\nx\nEOF\n)\"", true, {}, "commit"],
  ["git commit --dry-run", true, {}, null],
  ["git commit -m y", false, {}, null],
  ["echo git commit", true, {}, null],
  ["git commit-tree abc", true, {}, null],
  ["pnpm test", true, {}, "gatePass"],
  ["CI=1 pnpm test", false, {}, "gateFail"],
  ["pnpm test", false, { interrupt: true }, null],
  ["pnpm test", true, { background: true }, null],
  ["pnpm test", true, { agent: "a1" }, null],
  ["pnpm test | tail -5", true, {}, null],
  ["pnpm test && ls", true, {}, null],
  ["pnpm add -D typescript-eslint", true, {}, null],
  [undefined, true, {}, null],
];

for (const [command, ok, extra, expected] of commands)
  test(`bash cue ${expected} for ${command}`, () => {
    assert.equal(bashCue({ command, ok, ...extra }), expected);
  });

const sessions = [
  ["SessionStart", { source: "startup" }, false, "sessionStart"],
  ["SessionStart", { source: "clear" }, false, null],
  ["SessionStart", { source: "startup" }, true, null],
  ["SessionEnd", { reason: "logout" }, false, "sessionEnd"],
  ["SessionEnd", { reason: "resume" }, false, null],
  ["SessionEnd", { reason: "logout" }, true, null],
  ["PostCompact", {}, true, "compact"],
  ["StopFailure", {}, false, "agentFail"],
  ["Stop", {}, false, null],
];

for (const [event, payload, daemon, expected] of sessions)
  test(`session cue ${event} ${JSON.stringify(payload)} ${daemon}`, () => {
    assert.equal(sessionCue(event, payload, daemon), expected);
  });

test("segments drop cd, assignments and folders", () => {
  assert.deepEqual(commandSegments("cd x && A=1 /usr/bin/git commit | b"), [
    "git commit",
    "b",
  ]);
});

const written = [
  ["PostToolUse", { command: "pnpm test" }, "gatePass"],
  ["PostToolUseFailure", { command: "pnpm lint" }, "gateFail"],
];

for (const [event, input, expected] of written)
  test(`${event} writes a versioned cue file`, () => {
    const box = scratch();
    box.event(event, { tool_name: "Bash", tool_input: input });
    const [cue] = box.cues();
    assert.deepEqual(
      [cue.v, cue.event, cue.session, cue.agent],
      [1, expected, "sess-1", null],
    );
  });
