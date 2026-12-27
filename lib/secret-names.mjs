const SECRET_STEM =
  /password|passwd|passphrase|passcode|secret|token|contrase[nñ]a|apikey|credential|bearer|cookie|authori[sz]|authenti|pwd/i;
const SECRET_PART =
  /^(?:keys?|pass|auth|oauth|creds?|claves?|pw|(?:api|access|secret|private|client|ssh|app|master|db|auth|session|signing|encryption|deploy|license)keys?|(?:db|ssh|user|root|admin|smtp|ftp|my|pg|sql|mail)pass)$/i;
const WORD_BREAK = /[_\-.\d]+/;
const CAMEL_BREAK = /(?<=\p{Ll})(?=\p{Lu})|(?<=\p{Lu})(?=\p{Lu}\p{Ll})/u;
const ASSIGNED_NAME =
  /key|token|secret|pass|pwd|auth|cred|bearer|cookie|clave|contrase[nñ]a/i;
const WEAK_NAME = /^(?:[Pp]ass|[Tt]okens?|[Kk]eys?|[Aa]uth)$/;
const PLAIN_VALUE =
  /^(?:\p{L}\p{Ll}{0,13}(?:[-'’]\p{Ll}{1,12})?|\p{Lu}{1,8}|\d{1,6}(?:\/\d{1,6})?%?|\d{1,3}(?:,\d{3}){1,4}|\d{1,6}(?:\.\d{1,3})?[kKM])[.,;:!?)\]]*$/u;
const SOURCE_PATH =
  /^(?:[\w-]{1,40}\/){1,8}[\w.-]{1,60}\.(?:js|mjs|cjs|jsx|ts|tsx|json|md|py|sh|yml|yaml|toml|css|html|sql|rs|go)[.,;:!?)\]]*$/;
const ROUTE_NAME = /^authorization$/i;
const PROSE_LINE = /^(?:the|a|an|el|la|los|las)(?: \p{Ll}+){2,}\.?$/u;

export const isSecretName = (name) => {
  if (SECRET_STEM.test(name)) return true;
  const words = name.split(WORD_BREAK);
  const humps = words.flatMap((word) => word.split(CAMEL_BREAK));
  return words.concat(humps).some((word) => SECRET_PART.test(word));
};

export const hidesAfter = (name, separator) => {
  if (!separator.includes("=")) return isSecretName(name);
  return (
    ASSIGNED_NAME.test(name) ||
    isSecretName(name) ||
    name === name.toUpperCase()
  );
};

export const staysReadable = (name, separator, value) => {
  if (separator.includes("=")) return false;
  if (ROUTE_NAME.test(name)) return PROSE_LINE.test(value);
  return (
    WEAK_NAME.test(name) && (PLAIN_VALUE.test(value) || SOURCE_PATH.test(value))
  );
};
