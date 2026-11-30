export const PROVIDER_MODES = ["auto", "agy", "claude", "codex"];
export const AUTO_PROVIDER_ORDER = ["agy", "claude", "codex"];

export const DEFAULT_MODELS = {
  agy: "gemini-3.8-flash-low",
  claude: "haiku",
  codex: "gpt-6-luna",
};

const AGY_PRINT_TIMEOUT = "20s";
const AGY_EXEC_TIMEOUT_MS = 25_000;
const CLAUDE_EXEC_TIMEOUT_MS = 25_000;
const CODEX_EXEC_TIMEOUT_MS = 30_000;

const TIMEOUT_ERROR_RE = /timed?\s*out|etimedout|deadline/i;
const MISSING_BIN_ERROR_RE = /enoent|not found|no such file|cannot find|failed to spawn/i;

// Maps Herdr's AgentInfo `app` (OSC 7501) and `program.key` identifiers to provider modes.
const HERDR_AGENT_TO_PROVIDER = {
  antigravity: "agy",
  agy: "agy",
  claude: "claude",
  "claude-code": "claude",
  codex: "codex",
};

const PROVIDER_REGISTRY = {
  agy: {
    timeout: AGY_EXEC_TIMEOUT_MS,
    buildArgs(prompt, model) {
      const args = ["--disable-slash-commands", "--output-format", "text", "--print-timeout", AGY_PRINT_TIMEOUT];
      if (model) args.unshift("--model", model);
      args.push("-p", prompt);
      return args;
    },
  },
  claude: {
    timeout: CLAUDE_EXEC_TIMEOUT_MS,
    buildArgs(prompt, model) {
      const args = ["--output-format", "text", "--no-session-persistence", "--tools", ""];
      if (model) args.push("--model", model);
      args.push("-p", prompt);
      return args;
    },
  },
  codex: {
    timeout: CODEX_EXEC_TIMEOUT_MS,
    buildArgs(prompt, model) {
      const args = [
        "exec",
        "--ephemeral",
        "--skip-git-repo-check",
        "--sandbox",
        "read-only",
        "-c",
        'model_reasoning_effort="low"',
      ];
      if (model) args.push("--model", model);
      args.push("--", prompt);
      return args;
    },
  },
};

export function isValidProviderMode(value) {
  return typeof value === "string" && PROVIDER_MODES.includes(value);
}

export function normalizeProviderMode(value) {
  return isValidProviderMode(value) ? value : "auto";
}

export function nextProviderMode(current) {
  const idx = PROVIDER_MODES.indexOf(normalizeProviderMode(current));
  return PROVIDER_MODES[(idx + 1) % PROVIDER_MODES.length];
}

export function providerFromHerdrAgent(agent) {
  if (!agent || typeof agent !== "object") return null;
  const app = typeof agent.app === "string" ? agent.app.toLowerCase() : "";
  const key = typeof agent.program?.key === "string" ? agent.program.key.toLowerCase() : "";
  return HERDR_AGENT_TO_PROVIDER[app] ?? HERDR_AGENT_TO_PROVIDER[key] ?? null;
}

export function resolveProviderOrder(mode, { preferredProvider = null } = {}) {
  const normalized = normalizeProviderMode(mode);
  if (normalized !== "auto") return [normalized];
  if (preferredProvider && AUTO_PROVIDER_ORDER.includes(preferredProvider)) {
    return [preferredProvider, ...AUTO_PROVIDER_ORDER.filter((p) => p !== preferredProvider)];
  }
  return [...AUTO_PROVIDER_ORDER];
}

function candidateBins(name, homeDir) {
  const normalizedHome = typeof homeDir === "string" ? homeDir.replace(/[\\/]+$/, "") : "";
  const localBin = normalizedHome ? `${normalizedHome}/.local/bin/${name}` : "";
  return [name, localBin, `/opt/homebrew/bin/${name}`, `/usr/local/bin/${name}`].filter(Boolean);
}

export function resolveModel(provider, models) {
  const override = models && typeof models === "object" ? models[provider] : undefined;
  if (override === undefined) return DEFAULT_MODELS[provider] ?? "";
  return typeof override === "string" ? override.trim() : "";
}

export function listProviderOptions({ models = {}, activeProvider = null } = {}) {
  const matched = AUTO_PROVIDER_ORDER.includes(activeProvider) ? activeProvider : null;
  const matchedModel = matched ? resolveModel(matched, models) : "";
  const autoDetail = matched
    ? (matchedModel ? `${matched} · ${matchedModel}` : matched)
    : "Matches active CLI";

  return [
    { mode: "auto", label: "Auto", detail: autoDetail },
    ...AUTO_PROVIDER_ORDER.map((provider) => ({
      mode: provider,
      label: provider,
      detail: resolveModel(provider, models) || "default model",
    })),
  ];
}

export function classifyExecError(err) {
  const code = typeof err?.code === "string" ? err.code : "";
  const message = typeof err?.message === "string" ? err.message : String(err ?? "");
  const combined = `${code} ${message}`;
  if (TIMEOUT_ERROR_RE.test(combined)) return "timeout";
  if (code === "ENOENT" || MISSING_BIN_ERROR_RE.test(combined)) return "missing_bin";
  return "exec_error";
}

export function buildProviderSpec(provider, prompt, { models = {}, homeDir = "" } = {}) {
  const entry = PROVIDER_REGISTRY[provider];
  if (!entry) return null;

  const model = resolveModel(provider, models);
  return {
    provider,
    bins: candidateBins(provider, homeDir),
    args: entry.buildArgs(prompt, model),
    timeout: entry.timeout,
  };
}

function orderedBins(spec, binCache) {
  const cached = binCache?.get(spec.provider);
  if (!cached) return spec.bins;
  return [cached, ...spec.bins.filter((bin) => bin !== cached)];
}

export async function runWithProviders(
  prompt,
  { mode = "auto", preferredProvider = null, models = {}, homeDir = "", execFn, binCache = null, logger = null } = {}
) {
  const order = resolveProviderOrder(mode, { preferredProvider });
  const errors = [];

  for (const provider of order) {
    const spec = buildProviderSpec(provider, prompt, { models, homeDir });
    if (!spec) continue;

    let resolved = false;
    for (const bin of orderedBins(spec, binCache)) {
      try {
        const res = await execFn(bin, spec.args, { timeout: spec.timeout });
        resolved = true;
        binCache?.set(provider, bin);

        if (res?.code === 0 && res.stdout?.trim()) {
          return { provider, output: res.stdout, errors };
        }

        const reason = res?.code === 0 ? "empty_output" : "nonzero_exit";
        const detail = (res?.stderr ?? "").trim() || `exit ${res?.code ?? "unknown"}`;
        errors.push({ provider, bin, reason, detail });
        logger?.warn?.(`[auto-tab-namer] provider ${provider} failed (${reason}): ${detail}`);
        break;
      } catch (err) {
        const reason = classifyExecError(err);
        const detail = err instanceof Error ? err.message : String(err);

        if (reason === "missing_bin") {
          if (binCache?.get(provider) === bin) binCache.delete(provider);
          continue;
        }

        resolved = true;
        errors.push({ provider, bin, reason, detail });
        logger?.warn?.(`[auto-tab-namer] provider ${provider} aborted (${reason}): ${detail}`);
        break;
      }
    }

    if (!resolved) {
      errors.push({ provider, bin: spec.bins[0], reason: "missing_bin", detail: `${provider} binary not found` });
    }
  }

  return { provider: null, output: null, errors };
}
