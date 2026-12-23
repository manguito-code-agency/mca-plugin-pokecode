import { workspaceRoots } from "./host.mjs";
import { readJson } from "./store.mjs";

const OTHER_HOOK = /(?:^|[/\\"'\s])pokecode\.mjs(?![\w.-])/;

const list = (value) => (Array.isArray(value) ? value : []);

const runsOtherHook = (hook) =>
  [hook?.command, ...list(hook?.args)].some(
    (part) => typeof part === "string" && OTHER_HOOK.test(part),
  );

export const otherHookFile = (ctx, harness = ctx.harness) =>
  harness
    .hookFiles(ctx, workspaceRoots(ctx))
    .find((file) => harness.hooksOf(readJson(file)).some(runsOtherHook)) ??
  null;
