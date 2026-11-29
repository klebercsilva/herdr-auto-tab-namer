import test from "node:test";
import assert from "node:assert/strict";
import {
  buildPrompt,
  existingNameStillFits,
  extractTokens,
  hashText,
  isInactiveAgentTab,
  sanitizeLabel,
  stripVolatileNoise,
  tokenSimilarity,
} from "../mods/auto-tab-namer/activity.js";

test("stripVolatileNoise ignores timestamps, durations, spinners, and statusline metrics", () => {
  const snapA = stripVolatileNoise([
    "Running OAuthRefreshTokenTest",
    "Thought for 10.2s",
    "⠋ Processing 3/10 (30%) at 16:45:12",
    "Model: Gemini 4 Neon | Ctx: 157.5k | Total: 193.5k | Cost: $0.42 | Weekly: 31%",
  ]);
  const snapB = stripVolatileNoise([
    "Running OAuthRefreshTokenTest",
    "Thought for 18.9s",
    "⠹ Processing 4/10 (40%) at 16:46:05",
    "Model: Gemini 4 Neon | Ctx: 162.1k | Total: 201.0k | Cost: $0.49 | Weekly: 32%",
  ]);

  assert.deepEqual(snapA, snapB);
  assert.equal(hashText(snapA.join("\n")), hashText(snapB.join("\n")));
});

test("isInactiveAgentTab skips already-named idle or blocked agents without changes", () => {
  const tab = { named: true, name: "Fix statusline metrics", status: "blocked", changed_at: 1000 };
  const lead = { program: { agent: true }, cwd: "/repo/app", branch: "main" };
  const record = { name: "Fix statusline metrics", changedAt: 1000, cwd: "/repo/app", branch: "main" };

  assert.equal(isInactiveAgentTab(tab, lead, record), true);
  assert.equal(isInactiveAgentTab({ ...tab, status: "working" }, lead, record), false);
  assert.equal(isInactiveAgentTab({ ...tab, changed_at: 2000 }, lead, record), false);
  assert.equal(isInactiveAgentTab(tab, { ...lead, branch: "feat/new" }, record), false);
});

test("existingNameStillFits keeps current name when activity hash or tokens are stable", () => {
  const prevText = "Edited agy-statusline.mjs adding cost metrics and weekly quota buckets";
  const nextText = "Verified agy-statusline.mjs cost metrics and weekly quota output cleanly";
  const record = {
    name: "Fix statusline metrics",
    programKey: "antigravity",
    folder: "workspace/app",
    branch: "main",
    activityHash: hashText(prevText),
    tokens: extractTokens(prevText),
  };
  const ctx = {
    programKey: "antigravity",
    folder: "workspace/app",
    branch: "main",
    title: "Antigravity",
    stableText: nextText,
    activityHash: hashText(nextText),
    tokens: extractTokens(nextText),
  };

  assert.equal(existingNameStillFits("Fix statusline metrics", ctx, record), true);
  assert.ok(tokenSimilarity(record.tokens, ctx.tokens) > 0.3);
});

test("existingNameStillFits returns false when user switches to an unrelated task or branch", () => {
  const prevText = "Edited agy-statusline.mjs adding cost metrics";
  const nextText = "Debugging PostgreSQL deadlock in billing_invoices migration V018";
  const record = {
    name: "Fix statusline metrics",
    programKey: "antigravity",
    folder: "workspace/app",
    branch: "main",
    activityHash: hashText(prevText),
    tokens: extractTokens(prevText),
  };
  const ctxSameBranch = {
    programKey: "antigravity",
    folder: "workspace/app",
    branch: "main",
    title: "Antigravity",
    stableText: nextText,
    activityHash: hashText(nextText),
    tokens: extractTokens(nextText),
  };
  const ctxNewBranch = { ...ctxSameBranch, branch: "fix/invoice-deadlock", stableText: prevText };

  assert.equal(existingNameStillFits("Fix statusline metrics", ctxSameBranch, record), false);
  assert.equal(existingNameStillFits("Fix statusline metrics", ctxNewBranch, record), false);
});

test("buildPrompt includes KEEP rule when currentName is supplied and sanitizeLabel rejects KEEP", () => {
  const prompt = buildPrompt(
    { program: "Antigravity", folder: "workspace/app", branch: "main", title: "", tail: "running tests" },
    { currentName: "Fix statusline metrics" }
  );
  assert.ok(prompt.includes('Current tab name is "Fix statusline metrics"'));
  assert.ok(prompt.includes("reply with exactly KEEP"));
  assert.equal(sanitizeLabel("KEEP"), null);
  assert.equal(sanitizeLabel("NONE"), null);
  assert.equal(sanitizeLabel("Fix invoice deadlock"), "Fix invoice deadlock");
});
