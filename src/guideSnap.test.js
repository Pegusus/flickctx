const assert = require("assert");
const { labelTokens, pickElementForStep, refExists } = require("./guideSnap");

assert.deepStrictEqual(labelTokens("Click Elastic Kubernetes Service"), [
  "elastic",
  "kubernetes",
  "service",
]);

const elements = [
  { ref: "e1", text: "Search", role: "button", rect: { w: 80, h: 24 } },
  {
    ref: "e2",
    text: "Elastic Kubernetes Service",
    role: "link",
    rect: { w: 160, h: 20 },
  },
  { ref: "e3", text: "Clusters", role: "link", rect: { w: 60, h: 20 } },
  {
    ref: "e4",
    text: "Amazon Elastic Kubernetes Service lets you run Kubernetes on AWS without installing your own control plane",
    role: "link",
    rect: { w: 400, h: 60 },
  },
];

const hit = pickElementForStep({ label: "Click Elastic Kubernetes Service" }, elements);
assert.ok(hit);
assert.strictEqual(hit.ref, "e2");

const clusters = pickElementForStep({ label: "Open Clusters in the left nav" }, elements);
assert.ok(clusters);
assert.strictEqual(clusters.ref, "e3");

assert.strictEqual(pickElementForStep({ label: "Click Pods" }, elements), null);
assert.strictEqual(pickElementForStep({ label: "Next" }, elements), null);

assert.strictEqual(refExists("E2", elements), true);
assert.strictEqual(refExists("e9", elements), false);

console.log("guideSnap.test.js ok");
