import { isSecretName } from "./secret-names.mjs";

export const REDACTED = "[redacted]";
const CLOSES = String.raw`(?=$|\s|[,;:)\]}>|&*_~\`<…»—–/]|[.!?](?:\s|$))`;
export const quotedBody = (close) =>
  String.raw`(?:\\.|[^${close}\\\n]|${close}(?!${CLOSES}))*`;
const quoted = (open, close = open) => `${open}${quotedBody(close)}${close}?`;
const FENCED = "```(?:[\\w+-]{0,20} ?\\n)?[^`]*(?:```)?";
const QUOTES = [quoted('"'), quoted("'"), quoted("`"), quoted("“", "”")]
  .concat(quoted("‘", "’"), quoted("«", "»"))
  .join("|");
export const SECRET_VALUE = String.raw`(?:${FENCED}|\$?(?:${QUOTES})|[^\s"']\S*)`;
const UNQUOTED = String.raw`[^\s"'\`“‘«]\S*`;
const PASSWORD_WORD =
  "(?:password|passwd|passphrase|passcode|contraseña|clave|pwd)";
const EDGE_LEFT = /^[([{<*_~"'`“‘«]+/;
const EDGE_RIGHT = /(?<![.,;:!?)\]}>…*_~"'`”’»])[.,;:!?)\]}>…*_~"'`”’»]+$/;
const PLAIN_WORD = /^\p{L}+(?:['’-]\p{L}+)?$/u;
const TELLING_CHARS = 6;

export const UNSEEN_CHARS =
  /(?![\t\n])\p{Cc}|[\u00AD\u061C\u200B\u200C\u200E\u200F\u202A-\u202E\u2060\u2066-\u2069]/gu;
const PRIVATE_KEY =
  /-----BEGIN [A-Z ]{0,40}PRIVATE KEY(?: BLOCK)?-----(?!["'`]? \p{Ll}+ \p{Ll}+)[\s\S]*?(?:-----END [A-Z ]{0,40}PRIVATE KEY(?: BLOCK)?-----|$)/gu;
export const YAML_BLOCK =
  /^([ \t]*)((?:- )?["']?([\wñÑ.-]{0,40}?(?:pass|pwd|secret|token|key|auth|cred|clave|contrase[nñ]a)[\wñÑ.-]{0,40})["']?[ \t]?:[ \t]*[|>][-+0-9]{0,2})[ \t]*\n(?:(?:\1[ \t][^\n]*|[ \t]*)(?:\n|$))+/gim;

const URL_SIGN_IN =
  /:\/\/(?:[^\s/?#:@[]*:(?!\d{1,5}(?:\/|[?#][^\s@=]*=))\S*|[^\s/?#]+)@/g;
const BEARER = new RegExp(
  String.raw`\b(bearer[\`*]{0,3}) ` + SECRET_VALUE,
  "gi",
);
const PREFIXED_KEY =
  /(?<![\w-])(?:(?:sk|xox[abcdeoprs]|xapp)-[\w%.+/=-]{8,}|(?:gh[opsur]|npm|hf)_[A-Za-z0-9]{16,}|github_pat_\w{16,}|glpat-[\w-]{16,}|[sr]k_(?:live|test)_[A-Za-z0-9]{16,}|AIza[\w-]{20,})/g;
const NEXT_LINE_VALUE = new RegExp(
  [
    /((?:password|passwd|passphrase|passcode|contraseña|clave|pwd|token|secret|api[_-]?key|access[_-]?key)[\\`*_"']{0,3} ?[:=][*_]{0,2}[ \t]?\n(?: ?\n){0,3}[ \t]?)/,
    /(?:```[\w+-]{0,20} ?\n[^`]*(?:```)?|(?:`[^`\n]{1,200}`|(?![-*+#|>])(?=\S{0,200}\d)\S{4,200})(?= ?(?:\n|$)))/,
  ]
    .map((part) => part.source)
    .join(""),
  "gi",
);
const SIGNED_QUERY = /([?&](?:sig|signature)=)[^\s&"']+/gi;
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
const ARGUMENTS = String.raw`(?: [^\s|;&]{1,80}){0,12}?`;
const PASSWORD_OPTION = new RegExp(
  String.raw`(?<![\w-])(sshpass -p ?|(?:mysql|mysqldump|mysqladmin|mariadb)${ARGUMENTS} -p|docker login${ARGUMENTS} (?:-p[ =]?|--password[ =]))` +
    SECRET_VALUE,
  "g",
);
const PAIR_NAME = String.raw`(?:name|key)\\?["']? ?: ?\\?["']?([\wñÑ.-]{1,80})`;
const PAIR_GAP = String.raw`\\?["']?[ ,]{0,3}\n?[ ]?(?:- )?\\?["']?`;
const NAME_VALUE_PAIR = new RegExp(
  String.raw`((?<![\w-])${PAIR_NAME}${PAIR_GAP}value\\?["']? ?: ?)(?:[|>][-+]?(?:\n [^\n]*)+|${SECRET_VALUE})`,
  "gi",
);
const VALUE_NAME_PAIR = new RegExp(
  String.raw`((?<![\w-])value\\?["']? ?: ?)${SECRET_VALUE}(?=(${PAIR_GAP}${PAIR_NAME}))`,
  "gi",
);
const QUALIFIER = String.raw`(?: (?:for|of|on|de|del|para)(?: [^\s:=]{1,40}){1,3}| \([^()\n]{0,40}\)| (?:nueva?|actual|anterior|temporal|new|old|current|temp|temporary))`;
const QUALIFIED = new RegExp(
  String.raw`((?<![A-Za-z0-9_ñÑ])${PASSWORD_WORD}${QUALIFIER}{1,3}[\`*_]{0,3} ?[:=][*_\`]{0,3} ?)` +
    SECRET_VALUE,
  "gi",
);
const LINK_WORD = "(?:set to|is|to|es|a|was|era)(?: now)?:? ";
const QUALIFIED_PROSE = new RegExp(
  String.raw`((?<![A-Za-z0-9_ñÑ])(?:${PASSWORD_WORD}|token|secret|api[ _-]?key)${QUALIFIER}{1,3}[\`*_]{0,3}(?: ?[:=][*_\`]{0,3} ?| ${LINK_WORD}))(?!\[redacted\])(?:(${QUOTES})|(${UNQUOTED}))`,
  "gi",
);
const QUOTED_PROSE = new RegExp(
  String.raw`\b(${PASSWORD_WORD}[\`*]{0,3} (?:${LINK_WORD})?)(?:${QUOTES})`,
  "gi",
);
const BARE_PROSE = new RegExp(
  String.raw`(?<=${PASSWORD_WORD}[\`*]{0,3} (?:${LINK_WORD})?)(?!\[redacted\]|--)${UNQUOTED}`,
  "gi",
);
const TOKEN_PROSE = new RegExp(
  String.raw`(?<=(?:token|secret|api[ _-]?key)[\`*]{0,3} (?:is|es|was|era):? )(?!\[redacted\])(?:${QUOTES}|${UNQUOTED})`,
  "gi",
);

const tellingOnly = (value) => {
  const bare = value.replace(EDGE_LEFT, "").replace(EDGE_RIGHT, "");
  return bare.length >= TELLING_CHARS && !PLAIN_WORD.test(bare)
    ? REDACTED
    : value;
};

const hidePair = (match, head, name) =>
  isSecretName(name) ? `${head}${REDACTED}` : match;

const hidePairBefore = (match, head, tail, name) =>
  isSecretName(name) ? `${head}${REDACTED}` : match;

const hideQualified = (match, head, quoted, bare) =>
  `${head}${quoted ? REDACTED : tellingOnly(bare)}`;

const RULES = [
  [URL_SIGN_IN, `://${REDACTED}@`],
  [BEARER, `$1 ${REDACTED}`],
  [PREFIXED_KEY, REDACTED],
  [NEXT_LINE_VALUE, `$1${REDACTED}`],
  [SIGNED_QUERY, `$1${REDACTED}`],
  [SECRET_FLAG, `$1${REDACTED}`],
  [USER_FLAG, `$1${REDACTED}`],
  [PASSWORD_OPTION, `$1${REDACTED}`],
  [NAME_VALUE_PAIR, hidePair],
  [VALUE_NAME_PAIR, hidePairBefore],
  [QUALIFIED, `$1${REDACTED}`],
  [QUALIFIED_PROSE, hideQualified],
  [QUOTED_PROSE, `$1${REDACTED}`],
  [BARE_PROSE, tellingOnly],
  [TOKEN_PROSE, tellingOnly],
];

export const withoutKeys = (text) => text.replace(PRIVATE_KEY, REDACTED);

const replaced = (text, pattern, replacement) => {
  if (typeof replacement === "string")
    return text.replace(pattern, replacement);
  return text.replace(pattern, replacement);
};

export const applyRules = (text) =>
  RULES.reduce(
    (result, [pattern, replacement]) => replaced(result, pattern, replacement),
    text,
  );
