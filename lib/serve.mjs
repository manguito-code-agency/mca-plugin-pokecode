import { DEADLINE_MS, readPayload } from "./host.mjs";

export const serve = async (run, fallback = "") => {
  const finish = (output) => {
    if (output) process.stdout.write(output);
  };
  setTimeout(() => {
    finish(fallback);
    process.exit(0);
  }, DEADLINE_MS).unref();
  try {
    finish(run(await readPayload(process.stdin)));
  } catch {
    finish(fallback);
  }
};
