import { isActive, quietly, runHook } from "./hook.mjs";
import { coreEvents, isHelper } from "./harnesses/antigravity-events.mjs";
import { recordTerminal } from "./harnesses/antigravity-terminal.mjs";

export const NEUTRAL = "{}\n";

const injected = (line) =>
  `${JSON.stringify({
    injectSteps: [
      {
        ephemeralMessage: JSON.parse(line).hookSpecificOutput.additionalContext,
      },
    ],
  })}\n`;

export const runAntigravityHook = (ctx, payload) => {
  if (typeof payload?.conversationId !== "string" || !isActive(ctx))
    return NEUTRAL;
  if (!isHelper(payload)) quietly(recordTerminal, ctx, payload);
  const [view] = coreEvents(ctx, payload)
    .map((event) => runHook(ctx, event))
    .filter(Boolean);
  return view ? injected(view) : NEUTRAL;
};
