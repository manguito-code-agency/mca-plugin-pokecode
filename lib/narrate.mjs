import { basename, dirname } from "node:path";
import {
  ASSIGNMENT,
  CHECK_FAMILY,
  TEST_FAMILY,
  commandSegments,
} from "./cues.mjs";
import { REDACTED } from "./secret-rules.mjs";
import { clip, isSecretLabel, plainLines, redact } from "./text.mjs";
import {
  assistantRecords,
  blocksOf,
  textOf,
  transcriptRecords,
} from "./transcript.mjs";

const PROGRESS_TAIL_BYTES = 128 * 1024;
const LINE_MAX_CHARS = 140;
const NARRATION_MIN_WORDS = 2;
const PATH_LIMIT = 1000;
const COMMAND_LIMIT = 4000;
const HANDBACK_TOOL = "SubagentHandback";

const SURE_COMMANDS = [
  "cat",
  "sed",
  "awk",
  "grep",
  "rg",
  "ls",
  "wc",
  "xargs",
  "perl",
  "jq",
  "chmod",
  "mkdir",
  "pnpm",
  "npm",
  "npx",
  "node",
  "python",
  "python3",
  "git",
  "curl",
  "wget",
  "herdr-app",
  "vitest",
  "jest",
  "pytest",
  "mocha",
  "eslint",
  "tsc",
  "prettier",
  "knip",
  "adb",
  "ffmpeg",
  "magick",
];
const LOOSE_COMMANDS = ["find", "head", "tail", "echo"];
const RUN_VERB = /^(?:run|running|execute|executing|use|using)$/i;
const CONNECTOR = /^(?:to|and|on|for|with|in)$/i;
const DANGLING = /^(?:to|and|on|for|with|in|of|the|a|an|or)$/i;
const FILLER = new Set([
  "the",
  "a",
  "an",
  "file",
  "files",
  "it",
  "this",
  "that",
  "its",
  "output",
  "contents",
  "content",
  "result",
  "results",
  "of",
  "in",
  "on",
  "to",
  "and",
]);
const SURE_COMMAND = new RegExp(
  `(?<![\\w-])(?:${SURE_COMMANDS.join("|")})(?![\\w-])`,
  "i",
);
const TOOL_TAIL = new RegExp(
  `\\s+(?:with|using|via|through)\\s+(?:${SURE_COMMANDS.join("|")})(?![\\w-]).*$`,
  "i",
);
const CODE_SPAN = /`[^`]*`/g;
const PREPOSITION = /^(?:with|in|at|on|from|into|of|using|via)$/i;
const PATH_WORD = /\/|^~|^\.{1,2}$/;
const EXTENSION = /^[\w-][\w.-]*\.[A-Za-z][A-Za-z0-9]{0,4}$/;
const EXTENSION_LEAK = /\w\.[A-Za-z][A-Za-z0-9]{0,4}\b/;
const FLAG_WORD = /^--?[A-Za-z]/;
const RANGE_WORD = /^\d+[,:-]\d\w*$/;
const QUOTED_WORD = /^["']/;
const FILE_NAME = /\.[^.]+$/;
const IMAGE_NAME = /\.(?:png|jpe?g|gif|webp|svg)$/i;
const BUILDER = /^(?:[Bb]uild|[Gg]en(?:erate)?|[Mm]ake)(?![a-z])/;
const PICTURE_LINES = [
  [/compare|before|after|diff/i, "Comparing before and after pictures"],
  [/shot|screen/i, "Looking at a screenshot"],
];
const BARE_NAMES = new Set(["index", "main", "mod", "init", "__init__"]);
const VERBS = new Set(
  "add apply build capture change check clean compare confirm convert copy count create delete display dump edit extract find fix format generate get inspect install list look make merge move open preview print read remove rename render replace restart review run scan search see set show sort start stop strip swap test trace update verify view write".split(
    " ",
  ),
);
const IRREGULAR_ING = { format: "formatting" };

const TESTS_TOPIC = "the tests";

const TOPICS = [
  [
    /(^|\/)(tests?|__tests__|spec)\/|\.(test|spec)\.[a-z]+$|(^|\/)test_|_test\.[a-z]+$/,
    TESTS_TOPIC,
  ],
  [/(^|\/)(sprites?|art)\//, "the artwork"],
  [/(^|\/)build(\/|$)/, "the build results"],
  [
    /(^|\/)\.(claude|agents)\/([^/]+\/)?(agents|roles)\//,
    "a helper's instructions",
  ],
  [/(^|\/)\.claude\/hooks\//, "the automatic hooks"],
  [/(^|\/)\.(claude|agents\/state)\/plans\//, "the plan"],
  [/(^|\/)\.(claude|agents\/state)\/human-plan\//, "the plan summary"],
  [/(^|\/)package\.json$/, "the project settings"],
  [/(^|\/)(locales?|i18n)\//, "the translations"],
  [/(^|\/)(migrations?|schema)\/|\.sql$|schema\.prisma$/, "the database"],
  [/(^|\/)src\/?$/, "the code"],
  [/(^|\/)src\/pages\//, "a screen"],
  [/(^|\/)src\/components\//, "a shared component"],
];

const lowered = (word) => word.toLowerCase();
const trimWord = (word) =>
  word.replace(/^["'([]+|(?<!["'),.;:!?\]])["'),.;:!?\]]+$/g, "");
const isNoise = (word) => {
  const bare = trimWord(word);
  return (
    FLAG_WORD.test(bare) ||
    PATH_WORD.test(bare) ||
    EXTENSION.test(bare) ||
    ASSIGNMENT.test(bare) ||
    RANGE_WORD.test(bare)
  );
};
const leaks = (line) =>
  SURE_COMMAND.test(line) || line.includes("/") || EXTENSION_LEAK.test(line);
export const firstUsable = (...lines) =>
  lines.find((line) => line && !leaks(line)) ?? "";
const hidesNext = (inner) => redact(`${inner} Zz9zzzzz`).includes(REDACTED);
const withoutCode = (span) => {
  const inner = span.slice(1, -1);
  return isSecretLabel(span) || hidesNext(inner) ? inner : " / ";
};
const plainWords = (text) =>
  plainLines(clip(text, COMMAND_LIMIT).replace(CODE_SPAN, withoutCode))
    .join(" ")
    .split(" ")
    .filter(Boolean);
const tidy = (line) => {
  const trimmed = line.replace(/(?<![\s.:;,!])[\s.:;,!]+$/, "").trim();
  return trimmed.charAt(0).toUpperCase() + trimmed.slice(1);
};

const ing = (verb) => {
  if (IRREGULAR_ING[verb]) return IRREGULAR_ING[verb];
  if (/ie$/.test(verb)) return `${verb.slice(0, -2)}ying`;
  if (/[^e]e$/.test(verb)) return `${verb.slice(0, -1)}ing`;
  if (/^[^aeiou]*[aeiou][^aeiouwxy]$/.test(verb))
    return `${verb}${verb.at(-1)}ing`;
  return `${verb}ing`;
};

const gerund = (words) => {
  const [first = "", ...rest] = words;
  return [
    VERBS.has(lowered(first)) ? ing(lowered(first)) : first,
    ...rest,
  ].join(" ");
};

const commandOpener = (words) => {
  const lead = RUN_VERB.test(words[0] ?? "") ? 1 : 0;
  const word = lowered(words[lead] ?? "");
  const loose = LOOSE_COMMANDS.includes(word) && isNoise(words[lead + 1] ?? "");
  return SURE_COMMANDS.includes(word) || loose ? lead + 1 : 0;
};

const withoutNoise = (words) => {
  const kept = [];
  for (const word of words) {
    if (!isNoise(word)) {
      kept.push(word);
    } else if (PREPOSITION.test(kept.at(-1) ?? "")) {
      kept.pop();
    }
  }
  return kept;
};

const withoutDangling = (words) => {
  const end = words.findLastIndex((word) => !DANGLING.test(word));
  return words.slice(0, end + 1);
};

const isThin = (words) =>
  FILLER.has(lowered(words[0] ?? "")) ||
  !words.slice(1).some((word) => !FILLER.has(lowered(word)));

const leadingConnectors = (words) => {
  const first = words.findIndex((word) => !CONNECTOR.test(word));
  return first < 0 ? words.length : first;
};

const described = (description) => {
  const words = plainWords(description);
  const opener = commandOpener(words);
  let kept = withoutNoise(words.slice(opener));
  if (opener) kept = kept.slice(leadingConnectors(kept));
  kept = withoutDangling(
    kept.join(" ").replace(TOOL_TAIL, "").split(" ").filter(Boolean),
  );
  if (isThin(kept)) return "";
  return tidy(gerund(kept));
};

const firstSentence = (line) => {
  if (line.length <= LINE_MAX_CHARS) return line;
  return /^.+?[.!?](?=\s|$)/.exec(line)?.[0] ?? "";
};

const narrated = (text) => {
  const result = tidy(
    firstSentence(withoutDangling(withoutNoise(plainWords(text))).join(" ")),
  );
  if (
    result.split(" ").length < NARRATION_MIN_WORDS ||
    result.length > LINE_MAX_CHARS
  )
    return "";
  return result;
};

export const narration = (ctx, transcript, since) => {
  if (!transcript) return "";
  const record = assistantRecords(
    transcriptRecords(ctx, transcript, PROGRESS_TAIL_BYTES),
  )
    .reverse()
    .find((item) => textOf(blocksOf(item)));
  if (!record || !(Date.parse(record.timestamp) > since)) return "";
  return narrated(textOf(blocksOf(record)));
};

const humanise = (name) =>
  name
    .replace(/([a-z0-9])([A-Z])/g, "$1 $2")
    .replace(/[^A-Za-z0-9]+/g, " ")
    .trim()
    .toLowerCase();

const topicOf = (path) => {
  const full = clip(path, PATH_LIMIT);
  const name = basename(full);
  if (!name || redact(name) !== name) return "";
  const rule = TOPICS.find(([pattern]) => pattern.test(lowered(full)));
  if (rule) return rule[1];
  const isFile = FILE_NAME.test(name);
  const stem = name.replace(FILE_NAME, "") || name;
  const words = humanise(
    BARE_NAMES.has(lowered(stem)) ? basename(dirname(full)) : stem,
  );
  if (!words) return "";
  return `the ${words} ${isFile ? "file" : "folder"}`;
};

const pictureLine = (path) => {
  const name = basename(clip(path, PATH_LIMIT));
  if (!IMAGE_NAME.test(name)) return "";
  return (
    PICTURE_LINES.find(([pattern]) => pattern.test(name))?.[1] ??
    "Looking at the pictures"
  );
};

const about = (verb, path) => {
  const topic = topicOf(path);
  return topic ? `${verb} ${topic}` : "";
};

const pathWords = (words) =>
  words
    .filter(
      (word) =>
        !QUOTED_WORD.test(word) && !FLAG_WORD.test(word) && !/[<>]/.test(word),
    )
    .map(trimWord)
    .filter((word) => PATH_WORD.test(word) || EXTENSION.test(word));

const lastTopic = (words) =>
  pathWords(words).map(topicOf).filter(Boolean).at(-1) ?? "";

const withTopic = (verb, fallback) => (segment) =>
  `${verb} ${lastTopic(segment.split(/\s+/).slice(1)) || fallback}`;

const builtObject = (stem) => {
  const rest = humanise(stem.replace(BUILDER, ""));
  return rest ? `the ${rest}` : "";
};

const scriptTopic = (_segment, match) => {
  const path = match[1];
  const topic = topicOf(path);
  if (topic === TESTS_TOPIC) return "Running the tests";
  if (!topic) return "";
  const stem = basename(path).replace(FILE_NAME, "");
  if (BUILDER.test(stem)) return `Building ${builtObject(stem) || topic}`;
  return `Running ${topic.replace(/ file$/, " script")}`;
};

const viewedPicture = (segment) =>
  pictureLine(
    pathWords(segment.split(/\s+/).slice(1))
      .filter((word) => IMAGE_NAME.test(word))
      .at(-1),
  );

const redirected = (_segment, match) =>
  about("Changing", trimWord(match[1])) || "Changing the files";

const BASH_FAMILIES = [
  [TEST_FAMILY, () => "Running the tests"],
  [CHECK_FAMILY, () => "Checking the work for mistakes"],
  [
    /^(?:herdr-app\s+shot\b|(?:screencapture|sips|magick|convert|identify|ffmpeg|montage|pngquant)\b|adb\b.*screencap)/i,
    () => "Looking at the result",
  ],
  [
    /^(?:python3?|node|ruby|bash|sh|zsh)\s+(?:-\S+\s+)*(\S+\.(?:py|mjs|cjs|js|ts|sh|rb))\b/i,
    scriptTopic,
  ],
  [
    /^(?:(?:pnpm|npm|yarn|bun)\s+(?:run\s+)?build|make|expo\s+export)\b/i,
    () => "Building the project",
  ],
  [/^(?:sed|perl)\s(?:.*\s)?-[A-Za-z]*i/i, withTopic("Changing", "the files")],
  [/(?:^|\s)>>?\s*(?!&|\/dev\/null)(\S+)/, redirected],
  [/^(?:mv|cp|rm|mkdir|touch|chmod|ln)\b/i, () => "Tidying up the files"],
  [
    /^(?:cat|open|file|stat|ls|identify|qlmanage|display|imgcat)\b.*\.(?:png|jpe?g|gif|webp|svg)\b/i,
    viewedPicture,
  ],
  [/^(?:git|gh)\b/i, () => "Checking the change history"],
  [
    /^(?:cat|sed|head|tail|grep|egrep|rg|ls|find|wc|awk|less|more|tree|stat|file|du|nl|diff|sort|cut|jq|strings|xxd|bat|fd)\b/i,
    withTopic("Looking through", "the files"),
  ],
  [/^(?:curl|wget)\b/i, () => "Looking things up online"],
];

const bashLine = (command) => {
  const segments = commandSegments(command);
  for (const [pattern, describe] of BASH_FAMILIES) {
    for (const segment of segments) {
      const match = pattern.exec(segment);
      if (match) return describe(segment, match);
    }
  }
  return "";
};

const searching = (input) => (input.pattern ? "Looking through the code" : "");

const running = (input) =>
  firstUsable(described(input.description), bashLine(input.command));

const editing = (input) =>
  about("Changing", input.file_path ?? input.notebook_path);
const lookingUp = () => "Looking things up online";

const PROGRESS_LINES = {
  Read: (input) =>
    pictureLine(input.file_path) || about("Studying", input.file_path),
  Edit: editing,
  Write: editing,
  MultiEdit: editing,
  NotebookEdit: editing,
  Grep: searching,
  Glob: searching,
  Bash: running,
  WebFetch: lookingUp,
  WebSearch: lookingUp,
  [HANDBACK_TOOL]: () => null,
};

export const progressLine = (tool, input) =>
  Object.hasOwn(PROGRESS_LINES, tool) ? PROGRESS_LINES[tool](input) : "";
