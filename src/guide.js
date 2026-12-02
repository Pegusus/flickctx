/**
 * Guide mode — seamless on-screen pointer steps via the session bridge.
 *
 * Model returns a fenced block (stripped from chat text):
 *
 * ```flickctx-guide
 * {"done":false,"step":1,"label":"Open EKS in the left nav","action":"click","space":"display","x":0.08,"y":0.42,"w":0.1,"h":0.04}
 * ```
 *
 * Or switch browser tab first when the needed page isn't open:
 *
 * ```flickctx-guide
 * {"done":false,"step":1,"label":"Open AWS Console tab","action":"navigate","url":"https://console.aws.amazon.com/","urlMatch":"console.aws.amazon.com"}
 * ```
 *
 * Coords are normalized 0–1 in `space` (display = full screen capture).
 */

const TAB_HINTS = [
  {
    id: "aws",
    test: /\b(?:aws|amazon web services|console\.aws|aws console|rds|aurora|cloudwatch|eks|ec2|s3|iam|lambda|dynamodb|vpc)\b/i,
    urlIncludes: "console.aws.amazon.com",
    url: "https://console.aws.amazon.com/",
    titleIncludes: "aws",
    label: "Open AWS Console",
  },
  {
    id: "datadog",
    test: /\b(?:datadog|dd\.hq|app\.datadoghq|datadoghq)\b/i,
    urlIncludes: "datadoghq.com",
    url: "https://app.datadoghq.com/",
    titleIncludes: "datadog",
    label: "Open Datadog",
  },
  {
    id: "github",
    test: /\b(?:github\.com|gh pr|pull request)\b/i,
    urlIncludes: "github.com",
    url: "https://github.com/",
    titleIncludes: "github",
    label: "Open GitHub",
  },
  {
    id: "gcp",
    test: /\b(?:gcp|google cloud console|console\.cloud\.google)\b/i,
    urlIncludes: "console.cloud.google.com",
    url: "https://console.cloud.google.com/",
    titleIncludes: "google cloud",
    label: "Open Google Cloud Console",
  },
  {
    id: "azure",
    test: /\b(?:azure portal|portal\.azure)\b/i,
    urlIncludes: "portal.azure.com",
    url: "https://portal.azure.com/",
    titleIncludes: "azure",
    label: "Open Azure Portal",
  },
];

function isGuideIntent(question, explicit = false) {
  if (explicit) return true;
  const q = String(question || "").trim();
  if (!q) return false;
  return /\b(?:guide me|walk me(?: through)?|take me to|show me where|point me to|lead me|how do i (?:find|get to|open|reach|navigate)|how to (?:find|get to|open|reach|navigate))\b/i.test(
    q
  );
}

/** Infer a browser tab target from natural-language goal text. */
function inferTabHint(goal) {
  const g = String(goal || "").trim();
  if (!g) return null;
  for (const hint of TAB_HINTS) {
    if (hint.test.test(g)) {
      return {
        id: hint.id,
        url: hint.url,
        urlIncludes: hint.urlIncludes,
        titleIncludes: hint.titleIncludes,
        label: hint.label,
        openIfMissing: true,
      };
    }
  }
  return null;
}

function tabHintFromStep(step) {
  if (!step || typeof step !== "object") return null;
  const url = String(step.url || "").trim();
  const urlMatch = String(step.urlMatch || step.host || "").trim();
  const titleIncludes = String(step.titleMatch || step.titleIncludes || "").trim();
  const action = String(step.action || "").toLowerCase();
  const wantsNav =
    action === "navigate" ||
    action === "open_tab" ||
    action === "switch_tab" ||
    Boolean(url) ||
    Boolean(urlMatch);
  if (!wantsNav) return null;
  if (!url && !urlMatch && !titleIncludes) return null;
  return {
    url: url || (urlMatch ? `https://${urlMatch.replace(/^https?:\/\//, "")}` : ""),
    urlIncludes: urlMatch || "",
    titleIncludes,
    label: step.label || "Open the right tab",
    openIfMissing: step.openIfMissing !== false,
  };
}

function urlMatchesHint(url, hint) {
  const u = String(url || "").toLowerCase();
  if (!u || !hint) return false;
  const needle = String(hint.urlIncludes || "").toLowerCase();
  if (needle && u.includes(needle)) return true;
  if (hint.url) {
    try {
      const host = new URL(hint.url).hostname.toLowerCase();
      if (host && u.includes(host)) return true;
    } catch {
      /* ignore */
    }
  }
  return false;
}

function buildGuideStartPrompt(goal, imagePath) {
  const g = String(goal || "").trim() || "Help me find what I need on this screen.";
  return [
    "Flickctx GUIDE MODE is on. You are a UI navigator for the attached screenshot.",
    `Screenshot path: ${imagePath}`,
    "Look at the image carefully (vision / Read the image file).",
    "",
    "Your job: point to the SINGLE next UI control the user should click or look at to progress toward their goal.",
    "Do NOT list a full multi-step plan. Only the immediate next target on THIS screen.",
    "",
    "If the goal needs a different browser tab/page (e.g. AWS Console) and that page is NOT what the screenshot/context shows,",
    "return a navigate step FIRST so Flickctx can activate or open that tab — do not invent on-screen controls for the wrong site:",
    "```flickctx-guide",
    '{"done":false,"step":1,"label":"Open AWS Console tab","action":"navigate","url":"https://console.aws.amazon.com/","urlMatch":"console.aws.amazon.com"}',
    "```",
    "",
    "Reply with a short human sentence (1–2 lines), then exactly one fenced block:",
    "```flickctx-guide",
    '{"done":false,"step":1,"label":"short action label","action":"click","ref":"e3","selector":"optional CSS selector","space":"display","x":0.0,"y":0.0,"w":0.0,"h":0.0}',
    "```",
    "Rules:",
    "- space MUST be \"display\" (coords relative to the full screenshot).",
    "- x,y,w,h are normalized 0–1 floats for the target control.",
    "- If Set-of-Marks refs were provided in context, prefer `\"ref\"` (e.g. \"e3\"); use \"selector\" as fallback.",
    "- The label must name the control's visible text so Flickctx can match it to the page (e.g. \"Click Clusters\").",
    "- The screenshot includes the browser tab bar and address bar at the top; x,y are normalized over the WHOLE image, measure carefully.",
    "- label ≤ 48 chars, imperative (e.g. \"Click Clusters in the left nav\").",
    "- If the goal is already satisfied on this screen, set done:true and omit x/y (or set them to the confirming region).",
    "- If you cannot see a useful target, still return done:false with your best guess box, or done:true with label explaining why.",
    "",
    `User goal: ${g}`,
  ].join("\n");
}

function buildGuideAdvancePrompt(goal, stepNumber, imagePath, previousLabels = []) {
  const g = String(goal || "").trim();
  const n = Math.max(1, Number(stepNumber) || 1);
  const prev = (Array.isArray(previousLabels) ? previousLabels : [])
    .map((l) => String(l || "").trim())
    .filter(Boolean)
    .slice(-6);
  const lines = [
    "Flickctx GUIDE MODE — continue. The user followed the previous pointer.",
    `Fresh screenshot path: ${imagePath}`,
    "Look at this NEW screen (vision / Read the image file).",
    "",
    "Point to the SINGLE next UI control. Same format as before:",
    "```flickctx-guide",
    `{"done":false,"step":${n},"label":"…","action":"click","ref":"e3","space":"display","x":0,"y":0,"w":0,"h":0}`,
    "```",
    "Always reply with a short sentence AND exactly one flickctx-guide block — never only prose.",
    "Prefer `ref` from the Set-of-Marks list; the label must match that element's visible text.",
    "If a different browser tab/site is required and not visible, return action:\"navigate\" with url + urlMatch instead of fake coords.",
    "Return done:true ONLY if the original goal is visibly achieved on this screen. Otherwise keep guiding.",
    "Do not repeat a step the user already completed.",
  ];
  if (prev.length) {
    lines.push("", "Steps already shown:", ...prev.map((l, i) => `  ${i + 1}. ${l}`));
  }
  lines.push("", `Original goal: ${g}`, `This is guide step ${n}.`);
  return lines.join("\n");
}

function buildGuideRetryPrompt(goal, stepNumber) {
  const n = Math.max(1, Number(stepNumber) || 1);
  return [
    "Your last reply had no valid flickctx-guide block.",
    "Reply again with one short sentence, then exactly one fenced block:",
    "```flickctx-guide",
    `{"done":false,"step":${n},"label":"short imperative","action":"click","ref":"e3","space":"display","x":0.1,"y":0.1,"w":0.1,"h":0.05}`,
    "```",
    "Use a ref from the Set-of-Marks list when you can.",
    `Goal: ${String(goal || "").trim()}`,
  ].join("\n");
}

function clamp01(n) {
  const x = Number(n);
  if (!Number.isFinite(x)) return null;
  return Math.min(1, Math.max(0, x));
}

function normalizeUrlField(raw) {
  const s = String(raw || "")
    .trim()
    .slice(0, 500);
  if (!s) return "";
  if (/^https?:\/\//i.test(s)) return s;
  if (/^[a-z0-9.-]+\.[a-z]{2,}([/:].*)?$/i.test(s)) return `https://${s}`;
  return s;
}

function extractGuideBlock(text) {
  const src = String(text || "");
  const fence = /```\s*flickctx-guide\s*\n([\s\S]*?)```/i.exec(src);
  if (!fence) {
    return { cleanText: src.trim(), step: null };
  }
  const cleanText = (
    src.slice(0, fence.index) + src.slice(fence.index + fence[0].length)
  )
    .replace(/\n{3,}/g, "\n\n")
    .trim();
  let parsed;
  try {
    parsed = JSON.parse(fence[1].trim());
  } catch {
    return { cleanText: src.trim(), step: null };
  }
  if (!parsed || typeof parsed !== "object") {
    return { cleanText, step: null };
  }
  const done = Boolean(parsed.done);
  const label = String(parsed.label || parsed.text || "")
    .trim()
    .slice(0, 72);
  const action = String(parsed.action || "click").toLowerCase();
  const stepNum = Math.max(1, Number(parsed.step) || 1);
  const space =
    parsed.space === "primary" || parsed.space === "crop" ? "primary" : "display";
  const ref = String(parsed.ref || parsed.somRef || "")
    .trim()
    .slice(0, 32);
  const selector = String(parsed.selector || parsed.css || "")
    .trim()
    .slice(0, 400);
  const url = normalizeUrlField(parsed.url || "");
  const urlMatch = String(parsed.urlMatch || parsed.host || "")
    .trim()
    .slice(0, 200);
  const titleMatch = String(parsed.titleMatch || parsed.titleIncludes || "")
    .trim()
    .slice(0, 120);

  if (done) {
    return {
      cleanText,
      step: {
        done: true,
        step: stepNum,
        label: label || "Done",
        action,
        space,
        selector: selector || "",
        ref: ref || "",
        url,
        urlMatch,
        titleMatch,
      },
    };
  }

  const isNavigate =
    action === "navigate" || action === "open_tab" || action === "switch_tab";
  const x = clamp01(parsed.x);
  const y = clamp01(parsed.y);
  // Navigate / ref / selector-only steps are valid when the browser bridge can act.
  if ((x == null || y == null) && !selector && !ref && !(isNavigate && (url || urlMatch))) {
    return { cleanText, step: null };
  }
  let w = clamp01(parsed.w ?? parsed.width ?? 0.06) || 0.06;
  let h = clamp01(parsed.h ?? parsed.height ?? 0.05) || 0.05;
  if (w < 0.02) w = 0.06;
  if (h < 0.02) h = 0.05;
  if (x != null && y != null) {
    w = Math.min(w, 1 - x);
    h = Math.min(h, 1 - y);
  }

  return {
    cleanText,
    step: {
      done: false,
      step: stepNum,
      label: label || (isNavigate ? "Open the right tab" : "Next"),
      action: isNavigate ? "navigate" : action,
      space,
      selector: selector || "",
      ref: ref || "",
      url,
      urlMatch,
      titleMatch,
      x: x == null ? 0.45 : x,
      y: y == null ? 0.45 : y,
      w,
      h,
    },
  };
}

/** Map a guide step into the existing highlight payload shape. */
function guideStepToHighlightPayload(step) {
  if (!step || step.done) return null;
  const action = String(step.action || "").toLowerCase();
  if (action === "navigate" || action === "open_tab" || action === "switch_tab") {
    // Tab switch has no on-screen box until the page is ready.
    return null;
  }
  if (step.x == null || step.y == null) return null;
  return {
    space: step.space === "primary" ? "primary" : "display",
    highlights: [
      {
        x: step.x,
        y: step.y,
        w: step.w,
        h: step.h,
        label: step.label || "",
      },
    ],
  };
}

module.exports = {
  isGuideIntent,
  buildGuideStartPrompt,
  buildGuideAdvancePrompt,
  buildGuideRetryPrompt,
  extractGuideBlock,
  guideStepToHighlightPayload,
  inferTabHint,
  tabHintFromStep,
  urlMatchesHint,
  TAB_HINTS,
};
