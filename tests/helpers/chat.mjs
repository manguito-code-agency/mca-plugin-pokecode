import { utimesSync } from "node:fs";
import { join } from "node:path";
import { plant } from "./scratch.mjs";

export const planIn = (root, topic) =>
  `${root}/.agents/state/plans/${topic}.md`;
export const checklistIn = (root, topic) =>
  `${root}/.agents/state/human-plan/${topic}/CHECKLIST.md`;
export const PLAN = planIn("/w", "alpha");
export const OTHER = planIn("/w", "beta");

export const ALPHA = checklistIn(".", "alpha").slice(2);
export const ALPHA_PLAN = planIn(".", "alpha").slice(2);
export const BETA = planIn(".", "beta").slice(2);

export const read = (box, file_path, fields = {}) =>
  box.event("PreToolUse", {
    tool_name: "Read",
    tool_input: { file_path },
    ...fields,
  });

export const write = (box, file_path) => box.post("Write", { file_path });

export const workspace = (box) => join(box.home, "ws");

export const shell = (box, command, fields = {}) =>
  box.post("Bash", { command }, { cwd: workspace(box), ...fields });

export const made = (box, path, ageMs = 0) => {
  const full = plant(join(workspace(box), path), "x");
  const at = new Date(Date.now() - ageMs);
  utimesSync(full, at, at);
  return full;
};

export const topicsOf = (box) =>
  box.pointer().topics.map(({ topic, by }) => [topic, by]);
