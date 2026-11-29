import { exec, hc, home } from "herdr";
import { runWithProviders } from "./providers.js";
import {
  buildPrompt,
  cleanTitle,
  extractTokens,
  hashText,
  heuristicLabel,
  isTrivialShell,
  normalizeLines,
  pickLeadPane,
  sanitizeLabel,
  stripVolatileNoise,
} from "./activity.js";

const MAX_OUTPUT_CHARS = 1800;
const READ_LINES = "40";

export async function collectTabContext(tab, tabPanes) {
  const lead = pickLeadPane(tabPanes);
  if (!lead?.terminal) return null;

  let lines = [];
  try {
    const res = await hc(["read", "--lines", READ_LINES, lead.terminal]);
    if (res.code === 0) lines = normalizeLines(res.stdout).slice(-25);
  } catch {
    lines = [];
  }

  const tail = lines.join("\n").slice(-MAX_OUTPUT_CHARS);
  const stableText = stripVolatileNoise(lines).join("\n").slice(-MAX_OUTPUT_CHARS);
  const title = cleanTitle(lead.title);
  const folder = lead.cwd ? lead.cwd.split("/").filter(Boolean).slice(-2).join("/") : "";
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

export async function generateTabName(ctx, { mode = "auto", models = {}, currentName = null } = {}) {
  const { provider, output } = await runWithProviders(buildPrompt(ctx, { currentName }), {
    mode,
    models,
    homeDir: home(),
    execFn: exec,
  });

  const trimmed = (output ?? "").trim();
  if (provider && /^keep$/i.test(trimmed) && currentName) {
    return { name: currentName, provider, kept: true };
  }
  if (provider && /^none$/i.test(trimmed)) {
    return { name: null, provider, kept: false };
  }

  const aiLabel = sanitizeLabel(output);
  if (aiLabel) return { name: aiLabel, provider, kept: false };

  if (currentName) return { name: currentName, provider: null, kept: true };
  return { name: heuristicLabel(ctx), provider: null, kept: false };
}
