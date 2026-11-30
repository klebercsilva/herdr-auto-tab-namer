import test from "node:test";
import assert from "node:assert/strict";
import {
  buildProviderSpec,
  classifyExecError,
  isValidProviderMode,
  listProviderOptions,
  nextProviderMode,
  normalizeProviderMode,
  providerFromHerdrAgent,
  resolveModel,
  resolveProviderOrder,
  runWithProviders,
} from "../mods/auto-tab-namer/providers.js";

test("isValidProviderMode and normalizeProviderMode validate provider modes", () => {
  assert.equal(isValidProviderMode("agy"), true);
  assert.equal(isValidProviderMode("claude"), true);
  assert.equal(isValidProviderMode("codex"), true);
  assert.equal(isValidProviderMode("auto"), true);
  assert.equal(isValidProviderMode("unknown"), false);
  assert.equal(isValidProviderMode(null), false);
  assert.equal(isValidProviderMode(123), false);

  assert.equal(normalizeProviderMode("agy"), "agy");
  assert.equal(normalizeProviderMode("claude"), "claude");
  assert.equal(normalizeProviderMode("codex"), "codex");
  assert.equal(normalizeProviderMode("auto"), "auto");
  assert.equal(normalizeProviderMode("unknown"), "auto");
  assert.equal(normalizeProviderMode(null), "auto");
});

test("nextProviderMode cycles through auto, agy, claude, codex", () => {
  assert.equal(nextProviderMode("auto"), "agy");
  assert.equal(nextProviderMode("agy"), "claude");
  assert.equal(nextProviderMode("claude"), "codex");
  assert.equal(nextProviderMode("codex"), "auto");
});

test("providerFromHerdrAgent maps Herdr AgentInfo app and program.key directly", () => {
  assert.equal(providerFromHerdrAgent({ app: "antigravity", program: { key: "antigravity" } }), "agy");
  assert.equal(providerFromHerdrAgent({ app: null, program: { key: "agy" } }), "agy");
  assert.equal(providerFromHerdrAgent({ app: "claude-code", program: { key: "claude" } }), "claude");
  assert.equal(providerFromHerdrAgent({ app: "codex", program: { key: "codex" } }), "codex");
  assert.equal(providerFromHerdrAgent({ app: null, program: { key: "shell" } }), null);
  assert.equal(providerFromHerdrAgent(null), null);
});

test("resolveProviderOrder expands auto, prioritizes matching CLI, and isolates explicit providers", () => {
  assert.deepEqual(resolveProviderOrder("auto"), ["agy", "claude", "codex"]);
  assert.deepEqual(resolveProviderOrder("auto", { preferredProvider: "claude" }), ["claude", "agy", "codex"]);
  assert.deepEqual(resolveProviderOrder("auto", { preferredProvider: "codex" }), ["codex", "agy", "claude"]);
  assert.deepEqual(resolveProviderOrder("claude", { preferredProvider: "codex" }), ["claude"]);
  assert.deepEqual(resolveProviderOrder("codex"), ["codex"]);
});

test("classifyExecError distinguishes timeout, missing binary, and generic exec errors", () => {
  assert.equal(classifyExecError(new Error("command timed out after 25000ms")), "timeout");
  assert.equal(classifyExecError(Object.assign(new Error("deadline"), { code: "ETIMEDOUT" })), "timeout");
  assert.equal(classifyExecError(Object.assign(new Error("spawn agy"), { code: "ENOENT" })), "missing_bin");
  assert.equal(classifyExecError(new Error("No such file or directory")), "missing_bin");
  assert.equal(classifyExecError(new Error("permission denied")), "exec_error");
});

test("buildProviderSpec builds safe CLI args and consistent bin lists for all providers", () => {
  const agy = buildProviderSpec("agy", "test prompt", { homeDir: "/Users/dev/" });
  assert.deepEqual(agy.bins, [
    "agy",
    "/Users/dev/.local/bin/agy",
    "/opt/homebrew/bin/agy",
    "/usr/local/bin/agy",
  ]);
  assert.deepEqual(agy.args, [
    "--model",
    "gemini-3.8-flash-low",
    "--disable-slash-commands",
    "--output-format",
    "text",
    "--print-timeout",
    "20s",
    "-p",
    "test prompt",
  ]);

  const claude = buildProviderSpec("claude", "test prompt", { homeDir: "/Users/dev" });
  assert.ok(claude.bins.includes("/Users/dev/.local/bin/claude"));
  assert.deepEqual(claude.args, [
    "--output-format",
    "text",
    "--no-session-persistence",
    "--tools",
    "",
    "--model",
    "haiku",
    "-p",
    "test prompt",
  ]);

  const codexDefault = buildProviderSpec("codex", "test prompt", { homeDir: "/Users/dev" });
  assert.deepEqual(codexDefault.bins, [
    "codex",
    "/Users/dev/.local/bin/codex",
    "/opt/homebrew/bin/codex",
    "/usr/local/bin/codex",
  ]);
  assert.deepEqual(codexDefault.args, [
    "exec",
    "--ephemeral",
    "--skip-git-repo-check",
    "--sandbox",
    "read-only",
    "-c",
    'model_reasoning_effort="low"',
    "--model",
    "gpt-6-luna",
    "--",
    "test prompt",
  ]);

  const codexCustom = buildProviderSpec("codex", "test prompt", { models: { codex: "gpt-5.6-luna" } });
  assert.equal(codexCustom.args.includes("gpt-5.6-luna"), true);

  const agyNoModel = buildProviderSpec("agy", "test prompt", { models: { agy: "" } });
  assert.equal(agyNoModel.args.includes("--model"), false);

  const claudeBadModel = buildProviderSpec("claude", "test prompt", { models: { claude: 42 } });
  assert.equal(claudeBadModel.args.includes("--model"), false);

  assert.equal(buildProviderSpec("unknown", "test prompt"), null);
});

test("runWithProviders falls back from missing agy to mocked claude", async () => {
  const calls = [];
  const execFn = async (bin, args) => {
    calls.push(bin);
    if (bin.includes("agy")) throw new Error("ENOENT");
    if (bin === "claude") {
      assert.equal(args.at(-1), "describe tab");
      return { code: 0, stdout: "Fix checkout test\n", stderr: "" };
    }
    throw new Error(`Unexpected call: ${bin}`);
  };

  const result = await runWithProviders("describe tab", { mode: "auto", execFn });
  assert.equal(result.provider, "claude");
  assert.equal(result.output, "Fix checkout test\n");
  assert.equal(result.errors.length, 1);
  assert.equal(result.errors[0].reason, "missing_bin");
  assert.equal(calls.includes("codex"), false);
});

test("runWithProviders does not retry alternate binary paths after a timeout", async () => {
  const calls = [];
  const execFn = async (bin) => {
    calls.push(bin);
    if (bin === "agy") throw new Error("process timed out after 25000ms");
    if (bin === "claude") return { code: 0, stdout: "Debug cache TTL\n", stderr: "" };
    throw new Error("ENOENT");
  };

  const result = await runWithProviders("describe tab", { mode: "auto", homeDir: "/Users/dev", execFn });
  assert.equal(result.provider, "claude");
  assert.equal(result.output, "Debug cache TTL\n");
  assert.deepEqual(calls, ["agy", "claude"]);
  assert.equal(result.errors[0].reason, "timeout");
});

test("runWithProviders caches resolved binary paths and invalidates if binary disappears", async () => {
  const binCache = new Map();
  let calls = [];
  let localClaudeAvailable = true;

  const execFn = async (bin) => {
    calls.push(bin);
    if (bin === "/Users/dev/.local/bin/claude" && localClaudeAvailable) {
      return { code: 0, stdout: "Auth token fix\n", stderr: "" };
    }
    if (bin === "/opt/homebrew/bin/claude" && !localClaudeAvailable) {
      return { code: 0, stdout: "Auth token fix\n", stderr: "" };
    }
    throw new Error("ENOENT");
  };

  await runWithProviders("prompt 1", { mode: "claude", homeDir: "/Users/dev", execFn, binCache });
  assert.deepEqual(calls, ["claude", "/Users/dev/.local/bin/claude"]);
  assert.equal(binCache.get("claude"), "/Users/dev/.local/bin/claude");

  calls = [];
  await runWithProviders("prompt 2", { mode: "claude", homeDir: "/Users/dev", execFn, binCache });
  assert.deepEqual(calls, ["/Users/dev/.local/bin/claude"]);

  calls = [];
  localClaudeAvailable = false;
  await runWithProviders("prompt 3", { mode: "claude", homeDir: "/Users/dev", execFn, binCache });
  assert.equal(binCache.get("claude"), "/opt/homebrew/bin/claude");
});

test("runWithProviders handles empty stdout on exit 0 and explicit provider isolation", async () => {
  const calls = [];
  const execFn = async (bin) => {
    calls.push(bin);
    return { code: 0, stdout: "   \n", stderr: "" };
  };

  const result = await runWithProviders("describe tab", { mode: "claude", execFn });
  assert.equal(result.provider, null);
  assert.equal(result.output, null);
  assert.deepEqual(calls, ["claude"]);
  assert.equal(result.errors[0].reason, "empty_output");
});

test("resolveModel and listProviderOptions format provider and model options", () => {
  assert.equal(resolveModel("agy", {}), "gemini-3.8-flash-low");
  assert.equal(resolveModel("claude", { claude: "sonnet" }), "sonnet");
  assert.equal(resolveModel("codex", { codex: "" }), "");

  const options = listProviderOptions({ models: { claude: "sonnet" }, activeProvider: "claude" });
  assert.deepEqual(options, [
    { mode: "auto", label: "Auto", detail: "claude · sonnet" },
    { mode: "agy", label: "agy", detail: "gemini-3.8-flash-low" },
    { mode: "claude", label: "claude", detail: "sonnet" },
    { mode: "codex", label: "codex", detail: "gpt-6-luna" },
  ]);

  const unresolved = listProviderOptions();
  assert.equal(unresolved[0].detail, "Matches active CLI");
});
