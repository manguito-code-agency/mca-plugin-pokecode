export const SAY_MAX_CHARS = 240;

const INPUT_LIMIT = 20_000;
const LINE_LIMIT = 2000;
const LABEL_LIMIT = 80;
const OUTPUT_MAX_CHARS = 240;
const REDACTED = "[redacted]";
const SECRET_NAME =
  /key|token|secret|pass(?!ed|es|ing)|pwd|auth(?!or(?!i[sz]))|cred|bearer|cookie|clave|contrase[nñ]a|(?<![a-z])pw(?![a-z])/i;
const ASSIGNED_NAME = /pass|auth/i;
const WHOLE_LINE_NAME = /authorization|cookie|credential|creds/i;
const NAMED =
  /(?<![A-Za-z0-9_ñÑ])([A-Za-z_][\wñÑ-]{0,80})(\\?["'`*~]{0,3} ?(?::(?: ?(?:string|String|str))? ?=|=>|[:=])[`*~_]{0,3} ?(?:\\(?=["']))?)/g;
const CLOSES = String.raw`(?=$|\s|[,;:)\]}>|&*_~\`<…»—–/]|[.!?](?:\s|$))`;
const quotedBody = (close) =>
  String.raw`(?:\\.|[^${close}\\\n]|${close}(?!${CLOSES}))*`;
const quoted = (open, close = open) => `${open}${quotedBody(close)}${close}?`;
const FENCED = "```(?:[\\w+-]{0,20} ?\\n)?[^`]*(?:```)?";
const QUOTES = [quoted('"'), quoted("'"), quoted("`"), quoted("“", "”")]
  .concat(quoted("‘", "’"), quoted("«", "»"))
  .join("|");
const SECRET_VALUE = String.raw`(?:${FENCED}|\$?(?:${QUOTES})|[^\s"']\S*)`;
const VALUE = new RegExp(
  `(?:[Bb]asic )?${SECRET_VALUE}(?: / (?![\\w-]{1,40}[:=])${SECRET_VALUE})?`,
  "y",
);
const SPAN_VALUE = new RegExp(quotedBody("`").replace(/\*$/, "+"), "y");
const TRAILING_TICKS = /`{1,3}$/;
const REST_OF_LINE = /[^\n]+/y;
const SPACES = /[^\S\n]+/g;
const URL_SIGN_IN = /:\/\/[^\s/?#]+@/g;
const BEARER = new RegExp(
  String.raw`\b(bearer[\`*]{0,3}) ` + SECRET_VALUE,
  "gi",
);
const SECRET_FLAG = new RegExp(
  /(?<![\w-])(--[\w-]{0,40}?(?:key|token|secret|pass|pwd|auth|cred|bearer|cookie)[\w-]{0,40}[`*]{0,3} )(?!--)/
    .source + SECRET_VALUE,
  "gi",
);
const USER_PAIR = ['"', "'", "`"].map(
  (quote) => `${quote}[^\\s:${quote}]{0,100}:${quotedBody(quote)}${quote}?`,
);
const USER_FLAG = new RegExp(
  String.raw`(?<![\w-])(-u ?|--user[ =])(?:${USER_PAIR.join("|")}|[^\s:]{0,100}:\S+)`,
  "g",
);
const PROSE = new RegExp(
  String.raw`\b((?:password|passphrase|passcode|contraseña|clave)[\`*]{0,3} (?:(?:is|to|es|a) )?)(?:${QUOTES})`,
  "gi",
);
const PREFIXED_KEY = /(?<![\w-])(?:sk|xox[abeoprs]|xapp)-[\w-]{8,}/g;
const FENCE_BELOW =
  /((?:password|passwd|passphrase|passcode|contraseña|clave|pwd)[\\`*_"']{0,3} ?[:=][*_]{0,2}[ \t]?\n[ \t]?)```(?:[\w+-]{0,20} ?\n)?[^`]*(?:```)?/gi;
const SIGNED_QUERY = /([?&](?:sig|signature)=)[^\s&"']+/gi;
const CELL_MARKS = /[*`~"']/g;
const LABEL_CELL = /^[\wñÑ-]{1,40}:?$/;
const BASE64_KEY = /(?<![A-Za-z0-9+/])[A-Za-z0-9+/]{40}(?![A-Za-z0-9+/])/g;
const LONG_WORD = /[A-Za-z0-9_-]{16,}/g;
const ACCESS_KEY_ID = /^(?:AKIA|ASIA)[0-9A-Z]{16}$/;
const BASE32 = /^[A-Z2-7]+$/;
const MODEL_NAME = /^(?:claude|gemini)(?:-[a-z0-9]{1,10}){1,8}$/;

export const clip = (text, limit = INPUT_LIMIT) => {
  const value = String(text ?? "");
  if (value.length <= limit) return value;
  const head = value.slice(0, limit);
  return head.slice(0, Math.max(head.search(/\s\S*$/), 0));
};

export const cutLines = (text) =>
  clip(text)
    .split("\n")
    .map((line) => clip(line, LINE_LIMIT))
    .join("\n");

const isSecretName = (name, separator) =>
  SECRET_NAME.test(name) ||
  (separator === "=" &&
    (ASSIGNED_NAME.test(name) || name === name.toUpperCase()));

const valueAt = (text, match) => {
  const [head, name, separator] = match;
  const end = match.index + head.length;
  const openedBefore =
    text[match.index - 1] === "`" &&
    !head.includes("`") &&
    SECRET_NAME.test(name);
  const ticks = TRAILING_TICKS.exec(separator)?.[0].length ?? 0;
  const start = end - ticks;
  if (WHOLE_LINE_NAME.test(name)) return { start, pattern: REST_OF_LINE };
  return { start, pattern: openedBefore ? SPAN_VALUE : VALUE };
};

const maskNamed = (text) => {
  let masked = "";
  let from = 0;
  for (const match of text.matchAll(NAMED)) {
    const [, name, separator] = match;
    if (match.index < from || !isSecretName(name, separator)) continue;
    const { start, pattern } = valueAt(text, match);
    pattern.lastIndex = start;
    const value = pattern.exec(text);
    if (!value) continue;
    masked += `${text.slice(from, start)}${REDACTED}`;
    from = start + value[0].length;
  }
  return masked + text.slice(from);
};

export const isSecretLabel = (cell) => {
  const bare = cell.replace(CELL_MARKS, "").trim();
  return LABEL_CELL.test(bare) && SECRET_NAME.test(bare);
};

const cellsOf = (line) =>
  line.split(/(\||`[^`]*`)/).reduce(
    (cells, part) => {
      if (part === "|") cells.push("");
      else cells[cells.length - 1] += part;
      return cells;
    },
    [""],
  );

const maskRow = (line) => {
  if (!line.trimStart().startsWith("|")) return line;
  return cellsOf(line)
    .map((cell, index, cells) =>
      cell.trim() && index > 0 && isSecretLabel(cells[index - 1])
        ? ` ${REDACTED} `
        : cell,
    )
    .join("|");
};

const mixesCases = (word) =>
  /[a-z]/.test(word) && /[A-Z]/.test(word) && /\d/.test(word);

const isSecretWord = (word) =>
  ACCESS_KEY_ID.test(word) ||
  (/\d/.test(word) &&
    /[A-Za-z]/.test(word) &&
    !MODEL_NAME.test(word) &&
    (word.length >= 24 || BASE32.test(word)));

export const redact = (text) =>
  maskNamed(
    cutLines(text)
      .replace(SPACES, " ")
      .replace(URL_SIGN_IN, `://${REDACTED}@`)
      .replace(BEARER, `$1 ${REDACTED}`)
      .replace(PREFIXED_KEY, REDACTED)
      .replace(FENCE_BELOW, `$1${REDACTED}`)
      .replace(SIGNED_QUERY, `$1${REDACTED}`)
      .replace(SECRET_FLAG, `$1${REDACTED}`)
      .replace(USER_FLAG, `$1${REDACTED}`)
      .replace(PROSE, `$1${REDACTED}`)
      .split("\n")
      .map(maskRow)
      .join("\n"),
  )
    .replace(BASE64_KEY, (word) => (mixesCases(word) ? REDACTED : word))
    .replace(LONG_WORD, (word) => (isSecretWord(word) ? REDACTED : word));

export const plainLines = (text) =>
  redact(text)
    .replace(/```[\s\S]*?```/g, " ")
    .split(/\r?\n/)
    .map((line) =>
      line
        .replace(/\s+/g, " ")
        .trim()
        .replace(/!?\[([^[\]]*)\]\([^()[]*\)/g, "$1")
        .replace(/^(#{1,6}|>|[-*+]|\d{1,9}[.)]) /, "")
        .replace(/^[\s:|-]+$/, "")
        .replace(/\*\*|__|~~|`/g, "")
        .replace(/(^|\s)[*_]+(?=\S)/g, "$1")
        .replace(/(?<=[^\s*_])[*_]+(?=\s|$)/g, "")
        .replace(/\|/g, " ")
        .replace(/\s+/g, " ")
        .trim(),
    )
    .filter(Boolean);

export const plain = (text) =>
  plainLines(text).join("\n").slice(0, OUTPUT_MAX_CHARS);

export const spoken = (text) => {
  const line = plainLines(text).join(" ");
  if (line.length <= SAY_MAX_CHARS) return line;
  const cut = line.slice(0, SAY_MAX_CHARS - 1);
  const space = cut.lastIndexOf(" ");
  return `${(space > SAY_MAX_CHARS / 2 ? cut.slice(0, space) : cut).trimEnd()}…`;
};

export const label = (value) =>
  redact(value)
    .replace(/[^\w.:[\] -]/g, "")
    .slice(0, LABEL_LIMIT);

export const short = (text, max) => {
  const line = redact(text).replace(/\s+/g, " ").trim();
  return line.length > max ? `${line.slice(0, max - 1).trimEnd()}…` : line;
};
