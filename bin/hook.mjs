import { runHook } from "../lib/hook.mjs";
import { createContext } from "../lib/host.mjs";
import { serve } from "../lib/serve.mjs";

await serve((payload) => runHook(createContext(), payload));
