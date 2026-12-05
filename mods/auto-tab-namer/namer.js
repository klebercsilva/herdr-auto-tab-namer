import { providerFromHerdrAgent, runWithProviders } from "./providers.js";
import {
  buildPrompt,
  cleanTitle,
  extractFolderName,
  extractTokens,
  hashText,
  heuristicLabel,
  isTrivialShell,
  normalizeLines,
  parseDirective,
  sanitizeLabel,
  stripVolatileNoise,
} from "./activity.js";

const MAX_OUTPUT_CHARS = 1800;
const READ_LINES = "40";
const TAIL_LINES = 25;

export async function collectTabContext(tab, lead, { hcFn, logger = null } = {}) {
  if (!lead?.terminal) return null;

  let lines = [];
  try {
    const res = await hcFn(["read", "--lines", READ_LINES, lead.terminal]);
    if (res?.code === 0) {
      lines = normalizeLines(res.stdout).slice(-TAIL_LINES);
    } else if (res) {
      logger?.warn?.(`[auto-tab-namer] hc read failed for ${lead.terminal}: exit ${res.code}`);
    }
  } catch (err) {
    const detail = err instanceof Error ? err.message : String(err);
    logger?.warn?.(`[auto-tab-namer] hc read error for ${lead.terminal}: ${detail}`);
    lines = [];
  }

  const tail = lines.join("\n").slice(-MAX_OUTPUT_CHARS);
  const stableText = stripVolatileNoise(lines).join("\n").slice(-MAX_OUTPUT_CHARS);
  const title = cleanTitle(lead.title);
  const folder = extractFolderName(lead.cwd);
  const programKey = lead.program?.key ?? "";
  const trivial = isTrivialShell(lead, lines);
  const activityHash = hashText([programKey, lead.branch ?? "", folder, title, stableText].join("\n|\n"));
  const tokens = extractTokens(`${title} ${lead.branch ?? ""} ${stableText}`);

  return {
    tabId: tab.id,
    lead,
    program: lead.program?.name ?? "Terminal",
    programKey,
    title,
    cwd: lead.cwd ?? "",
    folder,
    branch: lead.branch ?? "",
    tail,
    stableText,
    trivial,
    activityHash,
    tokens,
  };
}

export async function generateTabName(
  ctx,
  {
    mode = "auto",
    preferredProvider = null,
    models = {},
    currentName = null,
    homeDir = "",
    execFn,
    binCache = null,
    logger = null,
  } = {}
) {
  const normalizedCurrent = currentName ? sanitizeLabel(currentName) ?? currentName : null;
  const { provider, output, errors } = await runWithProviders(buildPrompt(ctx, { currentName: normalizedCurrent }), {
    mode,
    preferredProvider: preferredProvider ?? providerFromHerdrAgent(ctx.lead),
    models,
    homeDir,
    execFn,
    binCache,
    logger,
  });

  if (provider) {
    const directive = parseDirective(output);
    if (directive === "KEEP" && normalizedCurrent) {
      return { name: normalizedCurrent, provider, kept: true, failed: false, errors };
    }
    if (directive === "NONE") {
      return { name: null, provider, kept: false, failed: false, errors };
    }

    const aiLabel = sanitizeLabel(output);
    if (aiLabel) {
      return { name: aiLabel, provider, kept: false, failed: false, errors };
    }
    if (normalizedCurrent) {
      return { name: normalizedCurrent, provider, kept: true, failed: false, errors };
    }
    return { name: heuristicLabel(ctx), provider: null, kept: false, failed: false, errors };
  }

  if (normalizedCurrent) {
    return { name: normalizedCurrent, provider: null, kept: true, failed: true, errors };
  }

  const fallback = heuristicLabel(ctx);
  return { name: fallback, provider: null, kept: false, failed: !fallback, errors };
}
