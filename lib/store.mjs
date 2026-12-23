import {
  closeSync,
  fstatSync,
  openSync,
  readFileSync,
  readSync,
  readdirSync,
  renameSync,
  rmSync,
  statSync,
  writeFileSync,
} from "node:fs";

export const FILE_MODE = 0o600;
const SMALL_FILE_LIMIT = 1024 * 1024;

export const isRegularFile = (path) => {
  try {
    return statSync(path).isFile();
  } catch {
    return false;
  }
};

export const readText = (path, limit = SMALL_FILE_LIMIT) => {
  try {
    const stat = statSync(path);
    return stat.isFile() && stat.size <= limit
      ? readFileSync(path, "utf8")
      : null;
  } catch {
    return null;
  }
};

export const readJson = (path) => {
  try {
    return JSON.parse(readText(path));
  } catch {
    return null;
  }
};

export const readTail = (path, bytes) => {
  if (!isRegularFile(path)) return "";
  const fd = openSync(path, "r");
  try {
    const size = fstatSync(fd).size;
    const start = Math.max(0, size - bytes);
    const buffer = Buffer.alloc(size - start);
    readSync(fd, buffer, 0, buffer.length, start);
    const text = buffer.toString("utf8");
    return start > 0 ? text.slice(text.indexOf("\n") + 1) : text;
  } finally {
    closeSync(fd);
  }
};

export const remove = (path) => rmSync(path, { force: true });

export const writeJson = (ctx, path, data) => {
  const tmp = `${path}.${ctx.pid}.tmp`;
  remove(tmp);
  try {
    const record = JSON.stringify({ ...data, harness: ctx.harness.id });
    writeFileSync(tmp, record, { flag: "wx", mode: FILE_MODE });
    renameSync(tmp, path);
  } finally {
    remove(tmp);
  }
};

export const writeMark = (path) => {
  remove(path);
  writeFileSync(path, "", { flag: "wx", mode: FILE_MODE });
};

export const files = (dir) => {
  try {
    return readdirSync(dir).sort();
  } catch {
    return [];
  }
};

export const prune = (ctx, dir, maxAgeMs) => {
  const cutoff = ctx.now() - maxAgeMs;
  for (const name of files(dir)) {
    const path = `${dir}/${name}`;
    try {
      if (statSync(path).mtimeMs < cutoff) remove(path);
    } catch {
      continue;
    }
  }
};
