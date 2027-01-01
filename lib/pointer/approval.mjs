import { clip } from "../text.mjs";
import { changePointer } from "./record.mjs";

const APPROVAL =
  /^(?:ok\b[\s,.:;!-]*)?(?:(?:approved?|aprobado|apruebo)(?![\p{L}\p{M}\p{N}_])|go(?: ahead(?![\p{L}\p{M}\p{N}_])|(?=[\s.!]*$)))/iu;
const REFUSAL =
  /\?|(?<![\p{L}\p{M}\p{N}_])(?:not|no|yet|but|wait|never|nothing|don['’]t|except|until|only|cancel|later|pero|espera|cuando|todavía|nunca)(?![\p{L}\p{M}\p{N}_])/iu;
const SENTENCE_END = /[.!](?=\s|$)|\n/;
const PASTED_BLOCKS = [
  /<pasted_content[^<>]{0,200}>(?:[\s\S]*<\/pasted_content[^<>]{0,200}>|[\s\S]*$)/gi,
  /<pasted_content[^<>]{0,200}>[\s\S]*?(?:<\/pasted_content[^<>]{0,200}>|$)/gi,
];
const PASTED_END = /<\/pasted_content[^<>]{0,200}>/gi;

const typedOf = (prompt, block) =>
  clip(prompt.replace(block, " ").replace(PASTED_END, " ").trim());

const approves = (typed) => {
  const said = APPROVAL.exec(typed);
  if (!said) return false;
  const [sentence] = typed.slice(said[0].length).split(SENTENCE_END, 1);
  return !REFUSAL.test(sentence);
};

const isApproval = (prompt) =>
  typeof prompt === "string" &&
  PASTED_BLOCKS.every((block) => approves(typedOf(prompt, block)));

export const markApproval = (ctx, payload) => {
  if (!isApproval(payload.prompt)) return;
  changePointer(ctx, payload, (pointer) => {
    const written = pointer.topics.filter((entry) => entry.by === "write");
    const candidates = written.length > 0 ? written : pointer.topics;
    const plan = candidates.find((entry) => entry.plan)?.plan;
    if (!plan) return null;
    return { ...pointer, approved: { at: ctx.now(), via: "chat", plan } };
  });
};
