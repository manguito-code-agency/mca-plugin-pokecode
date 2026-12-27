import { test } from "node:test";
import assert from "node:assert/strict";
import { lstatSync, readdirSync, readFileSync } from "node:fs";
import { join, relative } from "node:path";
import {
  findMatches,
  root,
  selfFiles,
} from "./helpers/genericity-patterns.mjs";

const SKIPPED = new Set([
  ".git",
  "node_modules",
  "pnpm-lock.yaml",
  "genericity.local.txt",
  ".DS_Store",
]);

function filesUnder(dir) {
  return readdirSync(dir)
    .filter((name) => !SKIPPED.has(name))
    .flatMap((name) => {
      const path = join(dir, name);
      return lstatSync(path).isDirectory() ? filesUnder(path) : [path];
    });
}

const files = filesUnder(root).map((path) =>
  relative(root, path).replaceAll("\\", "/"),
);

const MADE_UP = {
  "tests/antigravity-secrets.test.mjs": /^private key header$/,
  "tests/hostile.test.mjs": /^private key header$/,
  "tests/helpers/secret-forms.mjs": /^private key header$/,
  "tests/readable.test.mjs": /^(?:private key header|email: a@b\.test)$/,
};

const unexpected = (file, hit) => !MADE_UP[file]?.test(hit);

test("no personal, employer or secret data in repo files", () => {
  const offenders = files
    .filter((file) => !selfFiles.includes(file))
    .flatMap((file) => {
      const buffer = readFileSync(join(root, file));
      const text = buffer.includes(0) ? "" : buffer.toString("utf8");
      return findMatches(text)
        .filter((hit) => unexpected(file, hit))
        .map((hit) => `${file}: ${hit}`);
    });
  assert.deepEqual(offenders, []);
});

test("plain files only: no links and no executables", () => {
  const odd = files.filter((file) => {
    const stat = lstatSync(join(root, file));
    return !stat.isFile() || (stat.mode & 0o111) !== 0;
  });
  assert.deepEqual(odd, []);
});
