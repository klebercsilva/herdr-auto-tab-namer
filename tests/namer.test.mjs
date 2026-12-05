import test from "node:test";
import assert from "node:assert/strict";
import { collectTabContext, generateTabName } from "../mods/auto-tab-namer/namer.js";

test("collectTabContext reads terminal output, strips noise, and handles Windows paths", async () => {
  const tab = { id: "tab-1" };
  const lead = {
    terminal: "t1",
    title: "✦ Running tests",
    cwd: "C:\\Users\\dev\\workspace\\billing-service",
    branch: "feat/retry-queue",
    program: { key: "claude", name: "Claude Code", agent: true, shell: false },
  };

  const ctx = await collectTabContext(tab, lead, {
    hcFn: async (args) => {
      assert.deepEqual(args, ["read", "--lines", "40", "t1"]);
      return {
        code: 0,
        stdout: "\x1b[32mPASS\x1b[0m RetryQueueTest\nModel: Haiku | Ctx: 12k | Cost: $0.01\n",
        stderr: "",
      };
    },
  });

  assert.equal(ctx.tabId, "tab-1");
  assert.equal(ctx.folder, "workspace/billing-service");
  assert.equal(ctx.title, "Running tests");
  assert.equal(ctx.stableText, "PASS RetryQueueTest");
  assert.equal(ctx.trivial, false);
});

test("collectTabContext logs and continues gracefully when hc read fails or throws", async () => {
  const warnings = [];
  const logger = { warn: (msg) => warnings.push(msg) };
  const tab = { id: "tab-2" };
  const lead = { terminal: "t2", title: "Billing API", cwd: "/repo/app", branch: "main", program: { key: "nvim", name: "Neovim" } };

  const ctx = await collectTabContext(tab, lead, {
    hcFn: async () => {
      throw new Error("core unavailable");
    },
    logger,
  });

  assert.equal(ctx.tail, "");
  assert.equal(ctx.stableText, "");
  assert.equal(warnings.length, 1);
  assert.equal(await collectTabContext(tab, null, { hcFn: async () => ({ code: 0, stdout: "" }) }), null);
});

test("generateTabName honors formatted KEEP and NONE directives without falling back to heuristics", async () => {
  const ctx = {
    program: "zsh",
    folder: "workspace/app",
    branch: "feat/ignored-branch",
    title: "zsh",
    lead: { title: "zsh", program: { name: "zsh", key: "shell" } },
    tail: "$",
    stableText: "$",
  };

  const noneRes = await generateTabName(ctx, {
    mode: "claude",
    execFn: async () => ({ code: 0, stdout: "`NONE.`\n", stderr: "" }),
  });
  assert.deepEqual(noneRes, { name: null, provider: "claude", kept: false, failed: false, errors: [] });

  const keepRes = await generateTabName(ctx, {
    mode: "claude",
    currentName: "Auth middleware fix",
    execFn: async () => ({ code: 0, stdout: "KEEP.\n", stderr: "" }),
  });
  assert.deepEqual(keepRes, { name: "Auth Middleware Fix", provider: "claude", kept: true, failed: false, errors: [] });
});

test("generateTabName marks failure when all providers fail and falls back to heuristics when unnamed", async () => {
  const ctxWithBranch = {
    program: "zsh",
    folder: "workspace/app",
    branch: "fix/oauth-timeout",
    title: "zsh",
    lead: { title: "zsh", program: { name: "zsh", key: "shell" } },
    tail: "npm test",
    stableText: "npm test",
  };
  const failExec = async () => ({ code: 1, stdout: "", stderr: "auth expired" });

  const heuristicRes = await generateTabName(ctxWithBranch, { mode: "claude", execFn: failExec });
  assert.equal(heuristicRes.name, "Oauth Timeout");
  assert.equal(heuristicRes.provider, null);
  assert.equal(heuristicRes.failed, false);

  const keptRes = await generateTabName(ctxWithBranch, {
    mode: "claude",
    currentName: "OAuth timeout fix",
    execFn: failExec,
  });
  assert.equal(keptRes.name, "OAuth Timeout Fix");
  assert.equal(keptRes.kept, true);
  assert.equal(keptRes.failed, true);

  const noFallbackRes = await generateTabName(
    { ...ctxWithBranch, branch: "main" },
    { mode: "claude", execFn: failExec }
  );
  assert.equal(noFallbackRes.name, null);
  assert.equal(noFallbackRes.failed, true);
});

test("generateTabName in auto mode prioritizes the CLI matching the active session", async () => {
  const calls = [];
  const execFn = async (bin, args) => {
    calls.push({ bin, args });
    if (bin === "claude") return { code: 0, stdout: "Fix billing query\n", stderr: "" };
    if (bin === "codex") return { code: 0, stdout: "Refactor auth guard\n", stderr: "" };
    return { code: 0, stdout: "Update status bar\n", stderr: "" };
  };

  const claudeCtx = {
    program: "Claude Code",
    programKey: "claude",
    lead: { app: "claude-code", program: { key: "claude", name: "Claude Code" } },
    folder: "workspace/app",
    branch: "main",
    title: "Claude Code",
    stableText: "Optimizing billing SQL query",
  };
  const claudeRes = await generateTabName(claudeCtx, { mode: "auto", execFn });
  assert.equal(claudeRes.name, "Fix Billing Query");
  assert.equal(claudeRes.provider, "claude");
  assert.equal(calls[0].bin, "claude");
  assert.equal(calls[0].args.includes("haiku"), true);

  const codexCtx = {
    program: "Codex",
    programKey: "codex",
    lead: { app: "codex", program: { key: "codex", name: "Codex" } },
    folder: "workspace/app",
    branch: "main",
    title: "Codex",
    stableText: "Refactoring auth guard middleware",
  };
  const codexRes = await generateTabName(codexCtx, { mode: "auto", execFn });
  assert.equal(codexRes.name, "Refactor Auth Guard");
  assert.equal(codexRes.provider, "codex");
  assert.equal(calls[1].bin, "codex");
  assert.equal(calls[1].args.includes("gpt-6-luna"), true);
});
