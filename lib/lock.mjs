import { readFileSync, renameSync, lstatSync, writeFileSync } from "node:fs";
import { FILE_MODE, remove } from "./store.mjs";

const LOCK_WAIT_MS = 500;
const LOCK_STALE_MS = 2000;
const LOCK_RETRY_MS = 5;

const isStale = (ctx, path) => {
  try {
    return Math.abs(ctx.now() - lstatSync(path).mtimeMs) >= LOCK_STALE_MS;
  } catch {
    return false;
  }
};

const tryLock = (ctx, path) => {
  try {
    writeFileSync(path, String(ctx.pid), { flag: "wx", mode: FILE_MODE });
    return true;
  } catch {
    return false;
  }
};

export const take = (ctx, path) => {
  const claimed = `${path}.${ctx.pid}.claimed`;
  try {
    renameSync(path, claimed);
  } catch {
    return false;
  }
  remove(claimed);
  return true;
};

const breakStale = (ctx, path) => {
  const gate = `${path}.break`;
  if (!tryLock(ctx, gate)) {
    if (isStale(ctx, gate)) take(ctx, gate);
    return false;
  }
  try {
    return isStale(ctx, path) && take(ctx, path);
  } finally {
    remove(gate);
  }
};

const takeLock = (ctx, path) => {
  const deadline = ctx.now() + LOCK_WAIT_MS;
  while (ctx.now() < deadline) {
    if (tryLock(ctx, path)) return true;
    if (isStale(ctx, path) && breakStale(ctx, path)) continue;
    ctx.wait(LOCK_RETRY_MS);
  }
  return false;
};

const ownerOf = (path) => {
  try {
    return readFileSync(path, "utf8");
  } catch {
    return "";
  }
};

export const withLock = (ctx, path, action) => {
  const held = takeLock(ctx, path);
  try {
    return action();
  } finally {
    if (held && ownerOf(path) === String(ctx.pid)) remove(path);
  }
};
