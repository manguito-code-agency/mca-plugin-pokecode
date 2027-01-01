import { realpathSync, statSync } from "node:fs";
import { basename, dirname, isAbsolute, join, normalize } from "node:path";
import { expandHome } from "../transcript.mjs";
import { changePointer } from "./record.mjs";

const TOPICS_MAX = 5;
const PATH_LIMIT = 4096;
const CHECKLIST_PATH =
  /\/\.(?:claude|agents\/state)\/human-plan\/([^/]+)\/CHECKLIST\.md$/;
const PLAN_PATH = /\/\.(?:claude|agents\/state)\/plans\/([^/]+)\.md$/;
const TEMPLATE_PLAN = "TEMPLATE";
const STATE_ROOT = /^(.*\/(?:\.claude|\.agents\/state))\//;

const absolutePath = (ctx, rawPath) => {
  if (typeof rawPath !== "string" || !rawPath || rawPath.length > PATH_LIMIT)
    return "";
  const path = normalize(expandHome(rawPath, ctx.home));
  return isAbsolute(path) ? path : "";
};

export const bindingOf = (ctx, rawPath) => {
  const path = absolutePath(ctx, rawPath);
  const checklist = CHECKLIST_PATH.exec(path);
  if (checklist) return { topic: checklist[1], field: "checklist", path };
  const plan = PLAN_PATH.exec(path);
  if (plan && plan[1] !== TEMPLATE_PLAN)
    return { topic: plan[1], field: "plan", path };
  return null;
};

const rootOf = (path) => STATE_ROOT.exec(path ?? "")?.[1] ?? "";

const folderId = (path) => {
  try {
    const { dev, ino } = statSync(path, { bigint: true });
    return `${dev}:${ino}`;
  } catch {
    return path;
  }
};

const sameRoot = (entry, path) => {
  const known = rootOf(entry.checklist ?? entry.plan);
  const root = rootOf(path);
  return known === root || folderId(known) === folderId(root);
};

const isTopicFile = (path) => CHECKLIST_PATH.test(path) || PLAN_PATH.test(path);

const realOf = (path) => {
  try {
    const real = realpathSync(path);
    return isTopicFile(real) ? real : path;
  } catch {
    return path;
  }
};

const unlinked = (known, binding) => {
  if (!known || rootOf(known.checklist ?? known.plan) === rootOf(binding.path))
    return { known, binding };
  return {
    known: {
      ...known,
      checklist: realOf(known.checklist),
      plan: realOf(known.plan),
    },
    binding: { ...binding, path: realOf(binding.path) },
  };
};

const isWritten = (entry) => entry.by === "write";

export const withBinding = (pointer, spelled, by, at) => {
  const namesake = pointer.topics.find(
    (entry) => entry.topic === spelled.topic,
  );
  const same =
    namesake && sameRoot(namesake, spelled.path) ? namesake : undefined;
  if (by === "read" && !same && namesake && isWritten(namesake)) return null;
  const { known, binding } = unlinked(same, spelled);
  const { topic, field, path } = binding;
  const wasWritten = known !== undefined && isWritten(known);
  const written = by === "write" || wasWritten;
  const others = pointer.topics.filter((entry) => entry.topic !== topic);
  let place = written ? 0 : others.filter(isWritten).length;
  if (by === "read" && wasWritten) place = pointer.topics.indexOf(same);
  if (place >= TOPICS_MAX) return null;
  const current = pointer.topics[place];
  if (
    current?.topic === topic &&
    current[field] === path &&
    isWritten(current) === written
  )
    return null;
  const entry = {
    topic,
    checklist: known?.checklist ?? null,
    plan: known?.plan ?? null,
    [field]: path,
    at,
    by: written ? "write" : "read",
  };
  return {
    ...pointer,
    topics: others.toSpliced(place, 0, entry).slice(0, TOPICS_MAX),
  };
};

export const bindPath = (ctx, payload, by) => {
  const binding = bindingOf(ctx, payload.tool_input?.file_path);
  if (!binding) return;
  changePointer(ctx, payload, (pointer) =>
    withBinding(pointer, binding, by, ctx.now()),
  );
};

export const onPlanMode = (ctx, payload) => {
  const path = absolutePath(
    ctx,
    payload.tool_response?.filePath ?? payload.tool_input?.planFilePath,
  );
  if (
    dirname(path) !== join(ctx.home, ".claude", "plans") ||
    !path.endsWith(".md")
  )
    return;
  const at = ctx.now();
  const binding = { topic: basename(path, ".md"), field: "plan", path };
  changePointer(ctx, payload, (pointer) => ({
    ...(withBinding(pointer, binding, "write", at) ?? pointer),
    approved: { at, via: "plan-mode", plan: path },
  }));
};
