export const PROVIDER_MODES = ["auto", "agy", "claude", "codex"];
export const AUTO_PROVIDER_ORDER = ["agy", "claude", "codex"];

export const DEFAULT_MODELS = {
  agy: "gemini-3.8-flash-low",
  claude: "haiku",
  codex: "gpt-6-luna",
};

export function normalizeProviderMode(value) {
  return PROVIDER_MODES.includes(value) ? value : "auto";
}

export function nextProviderMode(current) {
  const idx = PROVIDER_MODES.indexOf(normalizeProviderMode(current));
  return PROVIDER_MODES[(idx + 1) % PROVIDER_MODES.length];
}

export function resolveProviderOrder(mode) {
  const normalized = normalizeProviderMode(mode);
  return normalized === "auto" ? [...AUTO_PROVIDER_ORDER] : [normalized];
}

export function buildProviderSpec(provider, prompt, { models = {}, homeDir = "" } = {}) {
  const localBin = homeDir ? `${homeDir}/.local/bin` : "";
  const model = models[provider] !== undefined ? models[provider] : DEFAULT_MODELS[provider];

  if (provider === "agy") {
    const args = ["--disable-slash-commands", "--output-format", "text", "--print-timeout", "20s"];
    if (model) args.unshift("--model", model);
    args.push("-p", prompt);
    return {
      provider,
      bins: ["agy", "/opt/homebrew/bin/agy", "/usr/local/bin/agy"],
      args,
      timeout: 25000,
    };
  }

  if (provider === "claude") {
    const args = ["--output-format", "text", "--no-session-persistence", "--tools", ""];
    if (model) args.push("--model", model);
    args.push("-p", prompt);
    return {
      provider,
      bins: ["claude", localBin && `${localBin}/claude`, "/opt/homebrew/bin/claude", "/usr/local/bin/claude"].filter(Boolean),
      args,
      timeout: 25000,
    };
  }

  if (provider === "codex") {
    const args = ["exec", "--ephemeral", "--skip-git-repo-check", "--sandbox", "read-only", "-c", 'model_reasoning_effort="low"'];
    if (model) args.push("--model", model);
    args.push("--", prompt);
    return {
      provider,
      bins: ["codex", "/opt/homebrew/bin/codex", "/usr/local/bin/codex", localBin && `${localBin}/codex`].filter(Boolean),
      args,
      timeout: 30000,
    };
  }

  return null;
}

export async function runWithProviders(prompt, { mode = "auto", models = {}, homeDir = "", execFn }) {
  const order = resolveProviderOrder(mode);

  for (const provider of order) {
    const spec = buildProviderSpec(provider, prompt, { models, homeDir });
    if (!spec) continue;

    for (const bin of spec.bins) {
      try {
        const res = await execFn(bin, spec.args, { timeout: spec.timeout });
        if (res?.code === 0 && res.stdout?.trim()) {
          return { provider, output: res.stdout };
        }
        // Binary ran and failed (non-zero exit or empty output); move to next provider.
        break;
      } catch {
        // Spawn failed (binary missing at this path); try next candidate path.
      }
    }
  }

  return { provider: null, output: null };
}
