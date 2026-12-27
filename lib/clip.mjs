const INPUT_LIMIT = 20_000;
const LINE_LIMIT = 2000;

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
