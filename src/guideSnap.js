/**
 * Snap a guide step to a real DOM element when the model gave a vision box
 * (often misplaced) but its label names something visible in the SoM list.
 */

const LABEL_NOISE = new Set([
  "click",
  "open",
  "select",
  "choose",
  "press",
  "tap",
  "go",
  "to",
  "the",
  "a",
  "an",
  "in",
  "on",
  "at",
  "of",
  "and",
  "then",
  "your",
  "left",
  "right",
  "top",
  "nav",
  "menu",
  "link",
  "button",
  "tab",
  "page",
  "sidebar",
  "navigation",
  "expand",
  "find",
  "look",
  "for",
  "from",
  "into",
  "with",
]);

function tokenize(text) {
  return String(text || "")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, " ")
    .split(" ")
    .filter(Boolean);
}

function labelTokens(label) {
  return tokenize(label).filter((t) => t.length > 1 && !LABEL_NOISE.has(t));
}

function elementHaystack(el) {
  return tokenize(
    [el.text, el.aria, el.name, el.role === "link" ? "" : el.role].filter(Boolean).join(" ")
  );
}

function scoreElement(tokens, phrase, el) {
  const hay = elementHaystack(el);
  if (!hay.length || !tokens.length) return 0;
  const haySet = new Set(hay);
  let hit = 0;
  for (const t of tokens) {
    if (haySet.has(t)) hit += 1;
  }
  let score = hit / tokens.length;
  const hayText = hay.join(" ");
  if (phrase && hayText.includes(phrase)) score += 0.35;
  // Prefer tighter matches (short link text over a whole paragraph).
  const extra = Math.max(0, hay.length - tokens.length);
  score -= Math.min(0.3, extra * 0.03);
  const rect = el.rect;
  if (rect && rect.w * rect.h > 400000) score -= 0.2;
  return score;
}

/**
 * @param {{ label?: string, ref?: string, selector?: string }} step
 * @param {Array<{ ref?: string, selector?: string, text?: string, aria?: string, name?: string, role?: string, rect?: {w:number,h:number} }>} elements
 * @returns {{ ref: string, selector: string, score: number } | null}
 */
function pickElementForStep(step, elements, { minScore = 0.65 } = {}) {
  const list = Array.isArray(elements) ? elements : [];
  if (!list.length || !step) return null;

  const tokens = labelTokens(step.label);
  if (!tokens.length) return null;
  const phrase = tokens.join(" ");

  let best = null;
  for (const el of list) {
    if (!el?.ref && !el?.selector) continue;
    const score = scoreElement(tokens, phrase, el);
    if (!best || score > best.score) {
      best = { el, score };
    }
  }
  if (!best || best.score < minScore) return null;
  return {
    ref: best.el.ref || "",
    selector: best.el.selector || "",
    score: best.score,
  };
}

/** True when the model's ref exists in the latest SoM list. */
function refExists(ref, elements) {
  const r = String(ref || "").trim().toLowerCase();
  if (!r) return false;
  return (Array.isArray(elements) ? elements : []).some(
    (el) => String(el?.ref || "").toLowerCase() === r
  );
}

module.exports = {
  labelTokens,
  pickElementForStep,
  refExists,
};
