import { test } from "node:test";
import assert from "node:assert/strict";
import {
  ALPHA_PLAN,
  BETA,
  PLAN,
  made,
  shell,
  topicsOf,
  write,
} from "./helpers/chat.mjs";
import { scratch } from "./helpers/scratch.mjs";
import { onlyReads } from "../lib/pointer/readonly.mjs";

const X = ALPHA_PLAN;
const HELPER = { agent_id: "a1", agent_type: "planner" };

const fresh = (command) => {
  const box = scratch();
  made(box, ALPHA_PLAN);
  shell(box, command);
  return box;
};

const READS = [
  `cat ${X}`,
  `head -n 5 ${X}`,
  `tail ${X}; stat ${X}`,
  `less ${X}`,
  `more ${X}`,
  `cd . && cat ${X}`,
  `grep -n "a > b | c" ${X}`,
  `grep 'x; rm y' ${X}`,
  `rg todo ${X} 2>/dev/null`,
  `diff ${X} /tmp/none >/dev/null 2>&1`,
  `LANG=C ls -l ${X}`,
  `cat ${X} | head -3 | wc -l`,
  `git log --oneline -- ${X}`,
  `git -C . --no-pager diff ${X}`,
  `git status && git show ${X}`,
  `cat ${X} # don't > touch`,
  `cat ${X} && \\\ncat ${X}`,
];

for (const command of READS)
  test(`only reading binds nothing: ${command}`, () => {
    assert.deepEqual(fresh(command).pointer().topics, []);
  });

const NOT_ONLY_READS = [
  `cat ${X} > /tmp/copy`,
  `cat /tmp/a >${X}`,
  `cat /tmp/a | tee ${X}`,
  `cat ${X} && touch ${X}`,
  `cat ${X} & touch ${X}`,
  `cat ${X} # don't\ntouch ${X} # won't`,
  `cat <<EOF\nx\nEOF\ntouch ${X}`,
  `cat a # x \\\ntouch ${X}`,
  `cat a\\\\\ntouch ${X}`,
  `ls "$(touch ${X})"`,
  `ls \`touch ${X}\``,
  `sed -i '' s/a/b/ ${X}`,
  `git checkout -- ${X}`,
  `git diff --output=${X}`,
  `less -o ${X} /tmp/a`,
  `rg --pre ./rewrite todo ${X}`,
  `env A=1 cat ${X}`,
];

for (const command of NOT_ONLY_READS)
  test(`may write, so it binds: ${JSON.stringify(command)}`, () => {
    assert.deepEqual(topicsOf(fresh(command)), [["alpha", "write"]]);
  });

test("a long run of digits is judged quickly", () => {
  const command = `cat ${"1".repeat(19_000)}`;
  const start = Date.now();
  assert.equal(onlyReads(command, 20_000), true);
  assert.ok(Date.now() - start < 200);
});

const GLOBS = ["*", "bet?", "{beta,gamma}", "[b]eta"];

for (const glob of GLOBS)
  test(`a ${glob} pattern is not a second topic`, () => {
    const box = fresh(`touch ${X} && ls .agents/state/plans/${glob}.md`);
    assert.deepEqual(topicsOf(box), [["alpha", "write"]]);
  });

for (const event of ["PostToolUse", "PostToolUseFailure"])
  test(`a helper's shell ${event} adds and moves no topic`, () => {
    const box = scratch();
    made(box, ALPHA_PLAN);
    made(box, BETA);
    shell(box, `touch ${ALPHA_PLAN}`);
    shell(box, `touch ${BETA}`);
    const before = box.pointer().topics;
    for (const command of [`touch ${ALPHA_PLAN}`, "touch .claude/plans/c.md"]) {
      made(box, ".claude/plans/c.md");
      box.event(event, {
        tool_name: "Bash",
        tool_input: { command },
        cwd: `${box.home}/ws`,
        ...HELPER,
      });
    }
    assert.deepEqual(box.pointer().topics, before);
  });

test("a helper's file edit still binds", () => {
  const box = scratch();
  box.post("Edit", { file_path: PLAN }, HELPER);
  write(box, PLAN);
  assert.deepEqual(topicsOf(box), [["alpha", "write"]]);
});

test("a long word of folder names is searched for a topic quickly", () => {
  const box = scratch();
  const start = Date.now();
  shell(box, `touch "${"plans/".repeat(3300)}"`);
  assert.ok(Date.now() - start < 60);
  assert.deepEqual(box.pointer().topics, []);
});
