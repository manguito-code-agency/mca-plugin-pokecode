import { execFileSync } from "node:child_process";
import { homedir } from "node:os";
import { isAbsolute } from "node:path";
import { CLAUDE } from "./harnesses/claude.mjs";

export const PAYLOAD_LIMIT = 16 * 1024 * 1024;
export const DEADLINE_MS = 3500;

const pause = (ms) =>
  Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, ms);

const processList = () =>
  execFileSync("/bin/ps", ["-A", "-ww", "-o", "pid=,ppid=,comm="], {
    encoding: "utf8",
    timeout: 1000,
    maxBuffer: 4 * 1024 * 1024,
    stdio: ["ignore", "pipe", "ignore"],
  });

const signalled = (pid) => {
  try {
    return process.kill(pid, 0);
  } catch {
    return false;
  }
};

export const createContext = ({
  env = process.env,
  home = homedir(),
  now = Date.now,
  wait = pause,
  pid = process.pid,
  ppid = process.ppid,
  harness = CLAUDE,
  processes = processList,
  isAlive = signalled,
} = {}) => ({ env, home, now, wait, pid, ppid, harness, processes, isAlive });

export const workspaceRoots = ({ env }) => [
  ...new Set(
    [env.CLAUDE_PROJECT_DIR, env.MCA_WORKSPACE].filter(
      (root) => typeof root === "string" && isAbsolute(root),
    ),
  ),
];

export const planRoot = ({ env }, payload) =>
  [env.MCA_WORKSPACE, env.CLAUDE_PROJECT_DIR, payload?.cwd].find(
    (root) => typeof root === "string" && isAbsolute(root),
  ) ?? "";

export const leadId = ({ env }) =>
  env.AGENT_SANDBOX_LEAD ?? env.HC_TERMINAL_ID ?? null;

export const isDaemonChat = ({ env }) =>
  Boolean(env.CLAUDE_AGENT_SDK_CLIENT_APP);

export const isSwitchedOff = ({ env }) => env.POKECODE_SKIP === "1";

export const readPayload = async (stream, limit = PAYLOAD_LIMIT) => {
  const chunks = [];
  let size = 0;
  for await (const chunk of stream) {
    size += chunk.length;
    if (size > limit) return null;
    chunks.push(chunk);
  }
  try {
    const payload = JSON.parse(Buffer.concat(chunks).toString("utf8"));
    return payload !== null && typeof payload === "object" ? payload : null;
  } catch {
    return null;
  }
};
