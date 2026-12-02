const assert = require("assert");
const {
  isGuideIntent,
  extractGuideBlock,
  guideStepToHighlightPayload,
  buildGuideStartPrompt,
  buildGuideAdvancePrompt,
  buildGuideRetryPrompt,
  inferTabHint,
  urlMatchesHint,
  tabHintFromStep,
} = require("./guide");

assert.strictEqual(isGuideIntent("where are the pods?"), false);
assert.strictEqual(isGuideIntent("guide me to the pods"), true);
assert.strictEqual(isGuideIntent("show me where the pods are"), true);
assert.strictEqual(isGuideIntent("walk me through opening clusters"), true);
assert.strictEqual(isGuideIntent("what is this error?"), false);
assert.strictEqual(isGuideIntent("hello", true), true);

const raw = `Click EKS next.

\`\`\`flickctx-guide
{"done":false,"step":1,"label":"Click EKS","action":"click","space":"display","x":0.1,"y":0.2,"w":0.08,"h":0.04}
\`\`\`
`;
const parsed = extractGuideBlock(raw);
assert.ok(parsed.step);
assert.strictEqual(parsed.step.done, false);
assert.strictEqual(parsed.step.label, "Click EKS");
assert.ok(parsed.cleanText.includes("Click EKS next"));
assert.ok(!parsed.cleanText.includes("flickctx-guide"));

const payload = guideStepToHighlightPayload(parsed.step);
assert.strictEqual(payload.space, "display");
assert.strictEqual(payload.highlights.length, 1);

const done = extractGuideBlock(
  '```flickctx-guide\n{"done":true,"label":"Pods list visible"}\n```'
);
assert.strictEqual(done.step.done, true);

const bySel = extractGuideBlock(
  '```flickctx-guide\n{"done":false,"step":2,"label":"Open Clusters","action":"click","selector":"a[href*=\\"clusters\\"]"}\n```'
);
assert.ok(bySel.step);
assert.strictEqual(bySel.step.selector.includes("clusters"), true);

const byRef = extractGuideBlock(
  '```flickctx-guide\n{"done":false,"step":1,"label":"Pods","action":"click","ref":"e4"}\n```'
);
assert.strictEqual(byRef.step.ref, "e4");

const nav = extractGuideBlock(
  '```flickctx-guide\n{"done":false,"step":1,"label":"Open AWS Console tab","action":"navigate","url":"https://console.aws.amazon.com/","urlMatch":"console.aws.amazon.com"}\n```'
);
assert.ok(nav.step);
assert.strictEqual(nav.step.action, "navigate");
assert.ok(nav.step.url.includes("console.aws.amazon.com"));
assert.strictEqual(guideStepToHighlightPayload(nav.step), null);
assert.ok(tabHintFromStep(nav.step));

const awsHint = inferTabHint("guide me to the AWS RDS ACU chart");
assert.ok(awsHint);
assert.strictEqual(awsHint.urlIncludes, "console.aws.amazon.com");
assert.ok(
  urlMatchesHint("https://us-east-1.console.aws.amazon.com/rds/home", awsHint)
);
assert.strictEqual(
  urlMatchesHint("https://app.datadoghq.com/logs", awsHint),
  false
);

const prompt = buildGuideStartPrompt("find pods", "/tmp/a.png");
assert.ok(prompt.includes("GUIDE MODE"));
assert.ok(prompt.includes("navigate"));

const adv = buildGuideAdvancePrompt("find pods", 2, "/tmp/b.png", ["Click Clusters"]);
assert.ok(adv.includes("Click Clusters"));
assert.ok(adv.includes("never only prose"));
assert.ok(buildGuideRetryPrompt("find pods", 2).includes("flickctx-guide"));

console.log("guide.test.js ok");
