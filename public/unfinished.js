// Speech recognition marks a result "final" at every pause, also in the middle of a sentence ("my date of birth is …").
// So a quiet moment after final words does not mean the caller is done. This rule of thumb decides whether the words so far
// look like an unfinished sentence; if they do, the turn is not sent and the stuck timer keeps running, so Bridge can finish it.
// It is a heuristic for English and it can be wrong both ways.

// Words that practically never end an answer.
const NEVER_LAST = new Set("a an the my your his her our their of and or but because if".split(" "));
// Words that end a fragment ("my name is") far more often than a sentence, except in short replies ("yes it is", "I do").
const RARELY_LAST = new Set("is are was were am be been will would can could should have has had do does did at on in to for with from by about as than into".split(" "));
const SHORT_REPLY_START = new Set("yes yeah yep no nope sure ok okay it that there here i".split(" "));

export function looksUnfinished(text) {
  const w = text.toLowerCase().replace(/[^a-z0-9' -]/g, " ").trim().split(/\s+/).filter(Boolean);
  if (!w.length) return false;
  const last = w.at(-1);
  if (last.endsWith("-")) return true; // "ca-"
  if (w.length >= 2 && last === w.at(-2) && last.length <= 4) return true; // a repeated sound or short word: "ca ca", "is is"
  if (NEVER_LAST.has(last)) return true;
  if (RARELY_LAST.has(last)) return !(w.length <= 3 && SHORT_REPLY_START.has(w[0].replace(/'.*/, "")));
  return false;
}
