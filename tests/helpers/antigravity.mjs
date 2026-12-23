import { readFileSync } from "node:fs";
import { join } from "node:path";
import { runAntigravityHook } from "../../lib/antigravity-hook.mjs";
import { ANTIGRAVITY } from "../../lib/harnesses/antigravity.mjs";
import { json, listing, plant, root, scratch } from "./scratch.mjs";

export const AGY_PID = 40;
export const RUNNER_PID = 50;
export const TABLE = `    1     0 /sbin/launchd\n   ${AGY_PID}     1 /opt/bin/agy\n   45    ${AGY_PID} /bin/sh\n   ${RUNNER_PID}    45 node\n`;

const fixtures = join(root, "tests", "fixtures", "antigravity");

export const conversation = (number) =>
  `00000000-0000-4000-8000-${String(number).padStart(12, "0")}`;

export const logFile = (home, id, name = "transcript_full.jsonl") =>
  join(
    home,
    ".gemini",
    "antigravity-cli",
    "brain",
    id,
    ".system_generated",
    "logs",
    name,
  );

export const agy = ({ table = TABLE, alive = true, ...options } = {}) => {
  const box = scratch(options);
  const calls = [];
  const atHome = (text) => text.replaceAll("<HOME>", box.home);
  const context = (extra) => ({
    ...box.context(extra),
    harness: ANTIGRAVITY,
    ppid: RUNNER_PID,
    processes: () => calls.push("ps") && table,
    isAlive: () => alive,
  });
  const send = (payload, extra) => runAntigravityHook(context(extra), payload);
  const events = (name) =>
    JSON.parse(
      atHome(readFileSync(join(fixtures, `${name}.json`), "utf8")),
    ).events.map((item) => item.payload);
  const transcript = (name, id) =>
    plant(
      logFile(box.home, id),
      atHome(readFileSync(join(fixtures, `${name}.jsonl`), "utf8")),
    );
  const call = (hookEventName, fields = {}, id = conversation(1)) => ({
    hookEventName,
    conversationId: id,
    rootConversationId: id,
    cwd: "/work/demo",
    transcriptPath: logFile(box.home, id),
    ...fields,
  });
  const record = (folder, end) => {
    const name = listing(join(box.state, folder)).find((item) =>
      item.endsWith(end),
    );
    return name ? json(join(box.state, folder, name)) : null;
  };
  const records = () =>
    listing(box.state)
      .filter((name) => name.endsWith(".json"))
      .map((name) => json(join(box.state, name)));
  return {
    ...box,
    calls,
    send,
    events,
    transcript,
    call,
    record,
    records,
    replay: (name) => events(name).map((payload) => send(payload)),
  };
};
