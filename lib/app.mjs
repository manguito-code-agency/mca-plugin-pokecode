import { chmodSync, lstatSync, mkdirSync, statSync } from "node:fs";
import { dirname, join } from "node:path";
import { planRoot } from "./host.mjs";
import { isRegularFile, readJson, readText } from "./store.mjs";

export const CUE_VERSION = 1;
export const POINTER_VERSION = 1;
export const MAX_AGE_MS = {
  agents: 12 * 60 * 60 * 1000,
  terminals: 12 * 60 * 60 * 1000,
  pending: 60 * 1000,
  progress: 7 * 24 * 60 * 60 * 1000,
  cues: 60 * 1000,
};

const DIR_MODE = 0o700;
const UI_STATE = ".pokecode-ui.json";
const MODEL_FILE = ["features", "progress", "progress.model.js"];
const MODEL_LIMIT = 256 * 1024;
const KIT_DEPTH = 16;
const PLAN_KINDS = {
  agents: String.raw`agents\\\/state`,
  claude: String.raw`\.claude(?:\\\/|\||\))`,
};

export const safeId = (value) =>
  String(value ?? "")
    .replace(/[^a-zA-Z0-9_-]/g, "")
    .slice(0, 100);

export const stateRoot = ({ home }) =>
  join(home, ".local", "state", "pokecode");

export const stateDir = (ctx, kind) => join(stateRoot(ctx), kind);

export const isLink = (path) =>
  lstatSync(path, { throwIfNoEntry: false })?.isSymbolicLink() === true;

const makePrivate = (dir) => {
  if (isLink(dir)) throw new Error("the state folder is a link");
  mkdirSync(dir, { recursive: true, mode: DIR_MODE });
  chmodSync(dir, DIR_MODE);
};

export const ensureStateDirs = (ctx, ...kinds) => {
  makePrivate(stateRoot(ctx));
  for (const kind of kinds) makePrivate(stateDir(ctx, kind));
};

export const agentFile = (ctx, session, id, kind) =>
  join(
    stateDir(ctx, "agents"),
    `${safeId(session)}__${safeId(id)}.${kind}.json`,
  );

export const pendingFile = (ctx, session, at, toolUseId) =>
  join(
    stateDir(ctx, "pending"),
    `${safeId(session)}__${at}__${safeId(toolUseId)}.json`,
  );

export const pointerFile = (ctx, session) =>
  join(stateDir(ctx, "progress"), `${safeId(session)}.json`);

export const cueFile = (ctx, at, count) =>
  join(stateDir(ctx, "cues"), `${at}-${ctx.pid}-${count}.json`);

export const sessionLock = (ctx, kind, session) =>
  join(stateDir(ctx, kind), `.${safeId(session)}.lock`);

export const endedFile = (ctx, session) =>
  join(stateDir(ctx, "agents"), `.${safeId(session)}.ended`);

export const modDir = ({ env, home }) =>
  join(
    env.HERDR_APP_HOME || join(home, ".config", "herdr-app"),
    "mods",
    "pokecode",
  );

export const isAppInstalled = (ctx) => isFolder(modDir(ctx));

const isFolder = (path) => {
  try {
    return statSync(path).isDirectory();
  } catch {
    return false;
  }
};

const isKitFolder = (folder) =>
  isFolder(join(folder, ".agents", "state")) ||
  isRegularFile(join(folder, ".agents", "kit.json"));

const insideKit = (root) => {
  let folder = root;
  for (let depth = 0; folder && depth < KIT_DEPTH; depth++) {
    if (isKitFolder(folder)) return true;
    const parent = dirname(folder);
    if (parent === folder) break;
    folder = parent;
  }
  return false;
};

export const planKind = (ctx, payload) =>
  ctx.env.MCA_WORKSPACE || insideKit(planRoot(ctx, payload))
    ? "agents"
    : "claude";

export const readModel = (ctx) =>
  readText(join(modDir(ctx), ...MODEL_FILE), MODEL_LIMIT);

export const acceptsPlans = (model, kind) => {
  const from = model?.indexOf("CHECKLIST_PATH =") ?? -1;
  if (from < 0) return false;
  const to = model.indexOf(";", from);
  return new RegExp(PLAN_KINDS[kind]).test(model.slice(from, to));
};

export const viewState = (ctx, payload) => {
  const ui = readJson(join(modDir(ctx), UI_STATE));
  if (!ui || typeof ui !== "object") return null;
  if (ui.open !== true || ui.page !== "progress") return "hidden";
  return acceptsPlans(readModel(ctx), planKind(ctx, payload))
    ? "shown"
    : "hidden";
};
