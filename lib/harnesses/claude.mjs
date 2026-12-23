import { join } from "node:path";

const PROJECT_FILES = ["settings.json", "settings.local.json"];

const list = (value) => (Array.isArray(value) ? value : []);

export const CLAUDE = {
  id: "claude",
  writesTerminal: false,
  hookFiles: (ctx, roots) => [
    ...roots.flatMap((root) =>
      PROJECT_FILES.map((name) => join(root, ".claude", name)),
    ),
    join(
      ctx.env.CLAUDE_CONFIG_DIR || join(ctx.home, ".claude"),
      "settings.json",
    ),
  ],
  hooksOf: (settings) =>
    Object.values(settings?.hooks ?? {}).flatMap((groups) =>
      list(groups).flatMap((group) => list(group?.hooks)),
    ),
  roleRoots: (ctx, chain) => [...chain, ctx.home],
  roleFile: (root, name) => join(root, ".claude", "agents", `${name}.md`),
};
