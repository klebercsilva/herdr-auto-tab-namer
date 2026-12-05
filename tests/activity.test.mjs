import test from "node:test";
import assert from "node:assert/strict";
import {
  buildPrompt,
  cleanTitle,
  existingNameStillFits,
  extractFolderName,
  extractTokens,
  hashText,
  hasNamedAutoTitle,
  heuristicLabel,
  isAutoManaged,
  isGenericTitle,
  isInactiveAgentTab,
  isTrivialShell,
  normalizeLines,
  parseDirective,
  pickLeadPane,
  sanitizeLabel,
  stripAnsi,
  stripVolatileNoise,
  tokenSimilarity,
  toTitleCase,
} from "../mods/auto-tab-namer/activity.js";

test("stripAnsi removes OSC, CSI, carriage returns, and C0 control bytes", () => {
  const raw = "\x1b]0;Window Title\x07\x1b[32mPASS\x1b[0m\r\nline\x00two\x07";
  assert.equal(stripAnsi(raw), "PASS\nlinetwo");
});

test("cleanTitle and normalizeLines sanitize terminal headers and divider lines", () => {
  assert.equal(cleanTitle("✦ [ ! ] Fix login flow  "), "Fix login flow");
  assert.deepEqual(normalizeLines("───\n  hello   world \n═══\nsecond line\n"), ["hello world", "second line"]);
});

test("extractFolderName supports both POSIX and Windows paths", () => {
  assert.equal(extractFolderName("/Users/dev/workspace/herdr-auto-tab-namer"), "workspace/herdr-auto-tab-namer");
  assert.equal(extractFolderName("C:\\Users\\dev\\projects\\billing-api\\"), "projects/billing-api");
  assert.equal(extractFolderName(""), "");
});

test("stripVolatileNoise ignores statuslines and metrics while preserving domain output", () => {
  const snapA = stripVolatileNoise([
    "Running OAuthRefreshTokenTest",
    "Model: InvoiceRecord",
    "Token: invalid signature",
    "Thought for 10.2s",
    "⠋ Processing 3/10 (30%) at 16:45:12",
    "Model: Gemini 4 Neon | Ctx: 157.5k | Total: 193.5k | Cost: $0.42 | Weekly: 31%",
  ]);
  const snapB = stripVolatileNoise([
    "Running OAuthRefreshTokenTest",
    "Model: InvoiceRecord",
    "Token: invalid signature",
    "Thought for 18.9s",
    "⠹ Processing 4/10 (40%) at 16:46:05",
    "Model: Gemini 4 Neon | Ctx: 162.1k | Total: 201.0k | Cost: $0.49 | Weekly: 32%",
  ]);

  assert.deepEqual(snapA, snapB);
  assert.ok(snapA.includes("Model: InvoiceRecord"));
  assert.ok(snapA.includes("Token: invalid signature"));
  assert.equal(hashText(snapA.join("\n")), hashText(snapB.join("\n")));
});

test("pickLeadPane prefers agent pane, then focused pane, then first pane", () => {
  const shell = { terminal: "t1", focused: false, program: { shell: true } };
  const focused = { terminal: "t2", focused: true, program: { shell: false } };
  const agent = { terminal: "t3", focused: false, program: { agent: true } };

  assert.equal(pickLeadPane([shell, focused, agent]), agent);
  assert.equal(pickLeadPane([shell, focused]), focused);
  assert.equal(pickLeadPane([shell]), shell);
  assert.equal(pickLeadPane([]), null);
});

test("isAutoManaged and hasNamedAutoTitle protect manually renamed tabs", () => {
  const lead = { program: { name: "Claude Code" } };
  assert.equal(isAutoManaged({ named: false, name: "1" }, lead, null), true);
  assert.equal(isAutoManaged({ named: true, name: "Fix auth" }, lead, "Fix auth"), true);
  assert.equal(isAutoManaged({ named: true, name: "Claude Code" }, lead, null), true);
  assert.equal(isAutoManaged({ named: true, name: "My Custom Tab" }, lead, "Fix auth"), false);

  assert.equal(hasNamedAutoTitle({ named: true, name: "Fix auth" }, { name: "Fix auth" }), true);
  assert.equal(hasNamedAutoTitle({ named: false, name: "1" }, { name: "1" }), false);
});

test("isInactiveAgentTab skips only idle or blocked already-named agents without changes", () => {
  const tab = { named: true, name: "Fix statusline metrics", status: "blocked", changed_at: 1000 };
  const lead = { program: { agent: true }, cwd: "/repo/app", branch: "main" };
  const record = { name: "Fix statusline metrics", changedAt: 1000, cwd: "/repo/app", branch: "main" };

  assert.equal(isInactiveAgentTab(tab, lead, record), true);
  assert.equal(isInactiveAgentTab({ ...tab, status: "idle" }, lead, record), true);
  assert.equal(isInactiveAgentTab({ ...tab, status: null }, lead, record), false);
  assert.equal(isInactiveAgentTab({ ...tab, status: "working" }, lead, record), false);
  assert.equal(isInactiveAgentTab({ ...tab, status: "done" }, lead, record), false);
  assert.equal(isInactiveAgentTab({ ...tab, changed_at: 2000 }, lead, record), false);
  assert.equal(isInactiveAgentTab(tab, { ...lead, branch: "feat/new" }, record), false);
});

test("existingNameStillFits matches tokens exactly without substring false positives", () => {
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

  // "api" must not falsely match "rapid" or "capital" via substring search.
  const unrelatedText = "Deploying rapid capital migration pipeline";
  const unrelatedCtx = {
    programKey: "antigravity",
    folder: "workspace/app",
    branch: "main",
    title: "",
    stableText: unrelatedText,
    activityHash: hashText(unrelatedText),
    tokens: extractTokens(unrelatedText),
  };
  assert.equal(existingNameStillFits("API auth fix", unrelatedCtx, record), false);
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

test("isTrivialShell handles empty, long single-line, and two-line Starship prompts", () => {
  const shell = { program: { shell: true } };
  const nonShell = { program: { shell: false } };

  assert.equal(isTrivialShell(nonShell, ["$"]), false);
  assert.equal(isTrivialShell(shell, []), true);
  assert.equal(isTrivialShell(shell, ["dev@macbook ~/workspace/herdr-auto-tab-namer (main) ❯"]), true);
  assert.equal(isTrivialShell(shell, ["~/workspace/herdr-auto-tab-namer main", "❯"]), true);
  assert.equal(isTrivialShell(shell, ["Error: ECONNREFUSED 127.0.0.1:5432", "❯"]), false);
  assert.equal(isTrivialShell(shell, ["line 1", "line 2", "❯"]), false);
});

test("isGenericTitle and heuristicLabel handle paths, hosts, and feature branches", () => {
  const lead = { terminal: "t1", title: "C:\\Users\\dev\\repo", program: { name: "zsh", key: "shell" } };
  assert.equal(isGenericTitle("C:\\Users\\dev\\repo", lead), true);
  assert.equal(isGenericTitle("dev@host", { ...lead, title: "dev@host" }), true);
  assert.equal(isGenericTitle("Billing API", { ...lead, title: "Billing API" }), false);

  assert.equal(heuristicLabel({ title: "Billing API", branch: "main", lead: { ...lead, title: "Billing API" } }), "Billing API");
  assert.equal(heuristicLabel({ title: "zsh", branch: "feat/oauth-refresh", lead: { ...lead, title: "zsh" } }), "Oauth Refresh");
  assert.equal(heuristicLabel({ title: "zsh", branch: "main", lead: { ...lead, title: "zsh" } }), null);
});

test("toTitleCase formats labels while preserving acronyms and camelCase identifiers", () => {
  assert.equal(toTitleCase("Job search discovery sweep"), "Job Search Discovery Sweep");
  assert.equal(toTitleCase("Review auth PR"), "Review Auth PR");
  assert.equal(toTitleCase("Fix OAuth token"), "Fix OAuth Token");
  assert.equal(toTitleCase("macOS sandbox fix"), "macOS Sandbox Fix");
  assert.equal(toTitleCase("CI/CD deploy check"), "CI/CD Deploy Check");
  assert.equal(toTitleCase("auto-tab namer"), "Auto-Tab Namer");
  assert.equal(toTitleCase("next.js route handler"), "Next.js Route Handler");
  assert.equal(toTitleCase("JOB SEARCH DISCOVERY SWEEP"), "Job Search Discovery Sweep");
});

test("parseDirective and sanitizeLabel enforce Title Case, max 4 words, and preserve valid error/failed titles", () => {
  assert.equal(parseDirective("KEEP"), "KEEP");
  assert.equal(parseDirective("`KEEP.`"), "KEEP");
  assert.equal(parseDirective("```\nNONE.\n```"), "NONE");
  assert.equal(parseDirective("Fix login flow"), null);

  assert.equal(sanitizeLabel("KEEP"), null);
  assert.equal(sanitizeLabel("NONE"), null);
  assert.equal(sanitizeLabel("Error: authentication expired"), null);
  assert.equal(sanitizeLabel("Sorry, I cannot name this tab"), null);
  assert.equal(sanitizeLabel("Failed to connect to daemon"), null);

  assert.equal(sanitizeLabel("Error boundary fix"), "Error Boundary Fix");
  assert.equal(sanitizeLabel("Failed login tests"), "Failed Login Tests");
  assert.equal(sanitizeLabel("Fix invoice deadlock"), "Fix Invoice Deadlock");
  assert.equal(sanitizeLabel("Job search discovery sweep"), "Job Search Discovery Sweep");
  assert.equal(sanitizeLabel("Job search - discovery sweep"), "Job Search Discovery Sweep");
  assert.equal(sanitizeLabel("Fix login token bug today"), "Fix Login Token Bug");
  assert.equal(sanitizeLabel("Fix Stripe webhook in production"), "Fix Stripe Webhook");
  assert.equal(sanitizeLabel("Port parser to C++ runtime"), "Port Parser To C++");
  assert.equal(sanitizeLabel("Refactor authentication middleware pipeline tests"), "Refactor Authentication");
});

test("buildPrompt includes Title Case, 2-3 word preference, max 4 words, KEEP rule, and stableText", () => {
  const prompt = buildPrompt(
    {
      program: "Antigravity",
      folder: "workspace/app",
      branch: "main",
      title: "",
      tail: "Model: X | Ctx: 10k\nrunning tests",
      stableText: "running tests",
    },
    { currentName: "Fix Statusline Metrics" }
  );
  assert.ok(prompt.includes("Title Case"));
  assert.ok(prompt.includes("Prefer 2 to 3 words; use 4 words only when needed for clarity, never more than 4 words."));
  assert.ok(prompt.includes('"Job Search Discovery Sweep"'));
  assert.ok(prompt.includes('Current tab name is "Fix Statusline Metrics"'));
  assert.ok(prompt.includes("reply with exactly KEEP"));
  assert.ok(prompt.includes("<terminal_output>\nrunning tests\n</terminal_output>"));
  assert.equal(prompt.includes("Ctx: 10k"), false);
});
