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

const SECRET = "hunter2-Pr0d!";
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

const HIDDEN = [
  `**Password:** ${SECRET}`,
  `__Password:__ ${SECRET}`,
  `_Password:_ ${SECRET}`,
  `**Password**: ${SECRET}`,
  `\`password\`: ${SECRET}`,
  `password: \`${SECRET}\``,
  `~~password~~: ${SECRET}`,
  `{\\"password\\":\\"${SECRET}\\"}`,
  `password => '${SECRET}'`,
  `password := "${SECRET}"`,
  `const token: string = "${SECRET}"`,
  `password:            ${SECRET}`,
  `pw: ${SECRET}`,
  `clave: ${SECRET}`,
  `**Contraseña:** ${SECRET}`,
  `Authorization: Basic ${SECRET}`,
  `Authorization: token ${SECRET}`,
  `Authorization: ApiKey ${SECRET}`,
  `Cookie: a=b; sid=${SECRET}`,
  `run --passphrase ${SECRET}`,
  `run --api-token ${SECRET}`,
  `run --access-token ${SECRET}`,
  `run --auth-token ${SECRET}`,
  `run --secret-key ${SECRET}`,
  `run --key ${SECRET}`,
  `curl -u bob:${SECRET}`,
  `curl --user=bob:${SECRET}`,
  `open http://h/x?a=1&sig=${SECRET}`,
  `use sk-${"ab12".repeat(3)}`,
  `PASSWORD=hunt'er2-${SECRET}`,
  `password: hunt"er2-${SECRET}`,
  `run \`--password\` ${SECRET}`,
  `send \`Bearer\` ${SECRET}`,
  `send **Bearer** ${SECRET}`,
  `use hunter2abcdefghij1klmnopqr`,
  `auth: Basic ${SECRET}`,
  `run --password hunt'er2-${SECRET}`,
  `send Bearer hunt'er2-${SECRET}`,
  `send Bearer "hunt er2 ${SECRET}"`,
  `curl -u bob:hunt'er2-${SECRET}`,
  `curl --user=bob:hunt"er2-${SECRET}`,
  `curl -u "bob:hunt er2 ${SECRET}"`,
  `password: ${SECRET}`,
  `{"password":"${SECRET}"}`,
  `TOKEN = ${SECRET}`,
  `send Bearer ${SECRET}`,
  `run --password ${SECRET}`,
  `clone https://bob:${SECRET}@host/x`,
  `id AKIA${"ABCD".repeat(4)}`,
  `seed ${"ABCD2345".repeat(2)}`,
  `secret ${"aB3/".repeat(10)}`,
  `password: \`correct horse ${SECRET}\``,
  `password: \`\`two ${SECRET}\`\``,
  `**password**: \`horse ${SECRET}\``,
  `\`password\`: \`two ${SECRET}\``,
  `\`password=horse ${SECRET}\``,
  `password=\`two ${SECRET}\``,
  `password:\`two ${SECRET}\``,
  `--password=\`two ${SECRET}\``,
  `run --password \`two ${SECRET}\``,
  `send Bearer \`two ${SECRET}\``,
  `curl -u \`bob:two ${SECRET}\``,
  "password: ```\n" + SECRET + "\n```",
  "password: ```sh\n" + SECRET + "\n```",
  `password: "hunt"er2-${SECRET}"`,
  `password: 'hunt'er2-${SECRET}'`,
  `password: 'it''s ${SECRET}'`,
  `PASSWORD="abc"${SECRET}`,
  `PASSWORD='abc'"${SECRET}"`,
  `run --password 'hunt'er2-${SECRET}'`,
  `curl -u 'bob:hunt'er2-${SECRET}'`,
  `password: $'hunt\\'er2 ${SECRET}'`,
  `password: “two ${SECRET}”`,
  `password: ‘it’s ${SECRET}’`,
  `Credentials: bob / ${SECRET}`,
  `**Credentials:** user / ${SECRET}`,
  `\`credentials\`: \`bob\` / \`${SECRET}\``,
  `credentials: bob, ${SECRET}`,
  `creds: bob ${SECRET}`,
  `User / password: bob / ${SECRET}`,
  `**User / password:** \`bob\` / \`${SECRET}\``,
  `the password is \`${SECRET}\``,
  `la contraseña es "${SECRET}"`,
  `set the password to '${SECRET}'`,
  `la clave «dos ${SECRET}»`,
  `the **passphrase** \`two ${SECRET}\``,
  `passcode \`${SECRET}\``,
  `password: «dos ${SECRET}»`,
  ...["a", "b", "p", "r", "s"].map((kind) => `use xox${kind}-${SECRET}`),
  `use xapp-${SECRET}`,
  "password: ```\nfirst line\n" + SECRET + "\n```",
  "password: ```sh\nexport A\n" + SECRET + "\n```",
];

const ROWS = [
  `| password | ${SECRET} |`,
  `| **API_KEY** | \`${SECRET}\` |`,
  `| user | bob | password | ${SECRET} |`,
  `| password | \`a|${SECRET}\` |`,
];

const cases = [
  ...Object.keys(OUTPUTS).flatMap((output) =>
    HIDDEN.map((value) => [output, value]),
  ),
  ...["reply", "helper report"].flatMap((output) =>
    ROWS.map((value) => [output, value]),
  ),
];

for (const [output, value] of cases)
  test(`${output} hides ${value}`, () => {
    const stored = OUTPUTS[output](scratch(), value);
    assert.match(stored, /\[redacted\]/);
    assert.doesNotMatch(stored, /hunter2|ab12ab12|ABCDABCD|ABCD2345|aB3\/aB3/);
  });

const KEPT = [
  ["**Status:** all good", "Status: all good"],
  ["Next: run the tests", "Next: run the tests"],
  ["see src/auth/token.ts:42 now", "see src/auth/token.ts:42 now"],
  ["the token expires soon", "the token expires soon"],
  ["a password reset was added", "a password reset was added"],
  ["run git push -u origin main", "run git push -u origin main"],
  ["run it -p 8080", "run it -p 8080"],
  ["run --verbose --dry-run", "run --verbose --dry-run"],
  ["| 1 | Auth review | done |", "1 Auth review done"],
  ["| # | Step | Status |", "# Step Status"],
  ["the task-manager and risk-model", "the task-manager and risk-model"],
  ["model claude-sonnet-4-5-20250929", "model claude-sonnet-4-5-20250929"],
  ["2 passed, 0 failed", "2 passed, 0 failed"],
  ["tests passed: 181", "tests passed: 181"],
  ["Author: the team", "Author: the team"],
  ["see [the guide](docs/a.md) and [b](c.md)", "see the guide and b"],
  [
    "branch fix/abc-1290-photo-upload-2 done",
    "branch fix/abc-1290-photo-upload-2 done",
  ],
  ['{"token":"", "page":"2"}', '{"token":[redacted], "page":"2"}'],
  ['password: "a b". Then go', "password: [redacted]. Then go"],
  ["password: 'a b', user bob", "password: [redacted], user bob"],
  ["the token is `main`", "the token is main"],
  [
    'La contraseña: "a b"… y luego seguimos',
    "La contraseña: [redacted]… y luego seguimos",
  ],
  ['password: "a b"» then', "password: [redacted]» then"],
  ['password: "a b"— then', "password: [redacted]— then"],
  ['password: "a b"– then', "password: [redacted]– then"],
  ['password: "a b"/next then', "password: [redacted]/next then"],
  ["use `password:` then run", "use password: [redacted] run"],
  ["`token=abc` then `pnpm test`", "token=[redacted] then pnpm test"],
];

for (const [value, expected] of KEPT)
  test(`normal text is kept: ${value}`, () => {
    assert.equal(OUTPUTS.reply(scratch(), value), expected);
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
