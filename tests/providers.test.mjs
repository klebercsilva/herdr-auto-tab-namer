import test from "node:test";
import assert from "node:assert/strict";
import {
  buildProviderSpec,
  nextProviderMode,
  normalizeProviderMode,
  resolveProviderOrder,
  runWithProviders,
} from "../mods/auto-tab-namer/providers.js";

test("normalizeProviderMode defaults invalid values to auto", () => {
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

test("resolveProviderOrder expands auto and isolates explicit providers", () => {
  assert.deepEqual(resolveProviderOrder("auto"), ["agy", "claude", "codex"]);
  assert.deepEqual(resolveProviderOrder("claude"), ["claude"]);
  assert.deepEqual(resolveProviderOrder("codex"), ["codex"]);
});

test("buildProviderSpec builds safe CLI args for agy, claude, and codex", () => {
  const agy = buildProviderSpec("agy", "test prompt");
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

  const codexDefault = buildProviderSpec("codex", "test prompt");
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
  assert.deepEqual(codexCustom.args, [
    "exec",
    "--ephemeral",
    "--skip-git-repo-check",
    "--sandbox",
    "read-only",
    "-c",
    'model_reasoning_effort="low"',
    "--model",
    "gpt-5.6-luna",
    "--",
    "test prompt",
  ]);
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
  assert.deepEqual(result, { provider: "claude", output: "Fix checkout test\n" });
  assert.equal(calls.includes("codex"), false);
});

test("runWithProviders falls back to mocked codex when agy and claude fail", async () => {
  const calls = [];
  const execFn = async (bin) => {
    calls.push(bin);
    if (bin.includes("agy")) throw new Error("ENOENT");
    if (bin === "claude") return { code: 1, stdout: "", stderr: "not logged in" };
    if (bin === "codex") return { code: 0, stdout: "Debug Redis cache\n", stderr: "" };
    throw new Error("ENOENT");
  };

  const result = await runWithProviders("describe tab", { mode: "auto", execFn });
  assert.deepEqual(result, { provider: "codex", output: "Debug Redis cache\n" });
  assert.equal(calls.filter((c) => c.includes("claude")).length, 1);
});

test("runWithProviders respects explicit provider selection without fallback", async () => {
  const calls = [];
  const execFn = async (bin) => {
    calls.push(bin);
    return { code: 1, stdout: "", stderr: "error" };
  };

  const result = await runWithProviders("describe tab", { mode: "claude", execFn });
  assert.deepEqual(result, { provider: null, output: null });
  assert.deepEqual(calls, ["claude"]);
});
