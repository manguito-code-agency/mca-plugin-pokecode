import { runHook } from "../../lib/hook.mjs";
import { createContext, readPayload } from "../../lib/host.mjs";

const { home, env, payloads } = await readPayload(process.stdin);
const context = createContext({ home, env, wait: () => {} });
const spent = payloads.map((payload) => {
  const before = process.cpuUsage();
  runHook(context, payload);
  const { user, system } = process.cpuUsage(before);
  return (user + system) / 1000;
});
process.stdout.write(JSON.stringify(spent));
