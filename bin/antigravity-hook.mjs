import { NEUTRAL, runAntigravityHook } from "../lib/antigravity-hook.mjs";
import { ANTIGRAVITY } from "../lib/harnesses/antigravity.mjs";
import { createContext } from "../lib/host.mjs";
import { serve } from "../lib/serve.mjs";

await serve(
  (payload) =>
    runAntigravityHook(createContext({ harness: ANTIGRAVITY }), payload),
  NEUTRAL,
);
