import { basename } from "node:path";
import { clip } from "./text.mjs";

export const ASSIGNMENT = /^[A-Za-z_]\w*=/;
const SHELL_SPLIT = /&&|\|\||;|\|/;
const HEREDOC = /<<-?\s*['"]?\w+/;
const GIT_COMMIT =
  /^git\s+(?:(?:-C|-c)\s+\S+\s+|--[\w-]+(?:=\S+)?\s+)*commit(?:\s|$)/;
const DRY_RUN = /--dry-run\b/;
const GATE_LINE = /^Gate:(.*)/;
const GATE_END = /^(?:\d+[.)]\s|Next:|Blocked:)/;
const BLOCKED_LINE = /^Blocked:/;
const PASS_ENTRY = /(?:→|->)\s*pass\b/g;
const FAIL_ENTRY = /(?:→|->)\s*fail\b/g;
const MARKUP = /[`*]/g;
const LIST_MARK = /^[\s>]*(?:[-+]\s+)?/;
const WAVE_MIN = 2;
const REPORT_LIMIT = 50_000;
const LINE_LIMIT = 5000;
const COMMAND_LIMIT = 20_000;

const argument = (names) => `(?<!\\S)(?:${names})(?::\\S+)?(?!\\S)`;

export const TEST_FAMILY = new RegExp(
  `^(?:pnpm|npm|yarn|bun|npx)\\b.*${argument("test|vitest|jest")}|^(?:jest|vitest|pytest|mocha)\\b|^python3?\\s+-m\\s+(?:unittest|pytest)\\b|^node\\s.*--test(?!\\S)`,
  "i",
);
export const CHECK_FAMILY = new RegExp(
  `^(?:pnpm|npm|yarn|bun|npx)\\b.*${argument("lint|validate|typecheck|check-types|format:check|knip|tsc|eslint|prettier")}|^(?:eslint|tsc|prettier|knip|sql-lint)\\b|^herdr-app\\s+check\\b|^node\\s.*--check(?!\\S)`,
  "i",
);

const SESSION_START_SOURCES = new Set(["startup", "resume", "fork"]);
const SESSION_END_REASONS = new Set(["prompt_input_exit", "logout", "other"]);

const withoutHeredoc = (command) => {
  const marker = HEREDOC.exec(command);
  if (!marker) return command;
  return (
    command.slice(0, marker.index) +
    command.slice(marker.index + marker[0].length).split("\n")[0]
  );
};

const withoutAssignments = (words) => {
  const index = words.findIndex((word) => !ASSIGNMENT.test(word));
  return index < 0 ? [] : words.slice(index);
};

export const commandSegments = (command) =>
  withoutHeredoc(clip(command, COMMAND_LIMIT))
    .split(new RegExp(`${SHELL_SPLIT.source}|\\n`))
    .map((part) =>
      withoutAssignments(
        clip(part, LINE_LIMIT).trim().split(/\s+/).filter(Boolean),
      ),
    )
    .filter((words) => words.length > 0 && words[0] !== "cd")
    .map(([first, ...rest]) => [basename(first), ...rest].join(" "));

const reportLines = (report) =>
  String(report ?? "")
    .slice(-REPORT_LIMIT)
    .split(/\r?\n/)
    .map((line) =>
      line
        .slice(0, LINE_LIMIT)
        .replace(LIST_MARK, "")
        .replace(MARKUP, "")
        .trim(),
    );

const gateText = (lines) => {
  const start = lines.findIndex((line) => GATE_LINE.test(line));
  if (start < 0) return "";
  const body = [GATE_LINE.exec(lines[start])[1].trim()];
  for (const line of lines.slice(start + 1)) {
    if (!line || GATE_END.test(line)) break;
    body.push(line);
  }
  return body.join("\n");
};

const countOf = (text, pattern) => text.match(pattern)?.length ?? 0;

export const gateOf = (report) => {
  const text = gateText(reportLines(report));
  return { pass: countOf(text, PASS_ENTRY), fail: countOf(text, FAIL_ENTRY) };
};

const endsBlocked = (report) => {
  const last = reportLines(report).filter(Boolean).at(-1) ?? "";
  return BLOCKED_LINE.test(last);
};

export const helperCue = ({
  report,
  stopped = false,
  last = false,
  wave = 1,
}) => {
  if (stopped || endsBlocked(report)) return "agentFail";
  const gate = gateOf(report);
  if (gate.fail > 0) return "gateFail";
  if (last && wave >= WAVE_MIN) return "allDone";
  if (gate.pass > 0) return "gatePass";
  return "agentDone";
};

const isCommit = (segment) =>
  GIT_COMMIT.test(segment) && !DRY_RUN.test(segment);

const isCheck = (segment) =>
  TEST_FAMILY.test(segment) || CHECK_FAMILY.test(segment);

export const bashCue = ({
  command,
  ok,
  agent = null,
  interrupt = false,
  background = false,
}) => {
  if (background) return null;
  const segments = commandSegments(command);
  if (ok && segments.some(isCommit)) return "commit";
  if (agent || segments.length === 0 || !isCheck(segments.at(-1))) return null;
  if (ok) return "gatePass";
  return interrupt ? null : "gateFail";
};

const SESSION_CUES = {
  SessionStart: (payload, daemon) =>
    !daemon && SESSION_START_SOURCES.has(payload.source)
      ? "sessionStart"
      : null,
  SessionEnd: (payload, daemon) =>
    !daemon && SESSION_END_REASONS.has(payload.reason) ? "sessionEnd" : null,
  PostCompact: () => "compact",
  StopFailure: () => "agentFail",
};

export const sessionCue = (event, payload, daemon) =>
  Object.hasOwn(SESSION_CUES, event)
    ? SESSION_CUES[event](payload, daemon)
    : null;
