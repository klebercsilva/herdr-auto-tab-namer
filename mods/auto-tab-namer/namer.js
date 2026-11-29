import { exec, hc } from "herdr";

const AGY_MODEL = "gemini-3.8-flash-low";
const AGY_BINS = ["agy", "/opt/homebrew/bin/agy"];
const MAX_LABEL_LEN = 32;
const MAX_OUTPUT_CHARS = 1800;
const READ_LINES = "40";
const DEFAULT_BRANCHES = new Set(["main", "master", "develop", "dev", "HEAD"]);

// Strips ANSI/OSC escape sequences and carriage returns from terminal snapshots.
export const stripAnsi = (raw) =>
  (raw ?? "")
    .replace(/\x1b\][^\x07\x1b]*(?:\x07|\x1b\\)/g, "")
    .replace(/\x1b\[[0-?]*[ -/]*[@-~]/g, "")
    .replace(/\x1b[@-Z\\-_]/g, "")
    .replace(/\r/g, "");

export function cleanTitle(raw) {
  return (raw ?? "")
    .replace(/^[^\p{L}\p{N}\p{Ps}\p{Pi}]+/u, "")
    .replace(/^\[ [!.] \] /, "")
    .trim();
}

export function normalizeLines(raw) {
  return stripAnsi(raw)
    .split("\n")
    .map((line) => line.replace(/\s+/g, " ").trim())
    .filter((line) => line.length > 0 && !/^[─━═\-_.~`│┃|]+$/.test(line));
}

export function hashText(text) {
  let h = 5381;
  for (let i = 0; i < text.length; i++) h = ((h << 5) + h + text.charCodeAt(i)) >>> 0;
  return h.toString(36);
}

export function pickLeadPane(tabPanes) {
  return tabPanes.find((p) => p.program?.agent) ?? tabPanes.find((p) => p.focused) ?? tabPanes[0] ?? null;
}

export function isAutoManaged(tab, lead, savedName) {
  if (!tab.named) return true;
  if (savedName && tab.name === savedName) return true;
  const prog = lead?.program?.name;
  return Boolean(prog && tab.name === prog);
}

function isGenericTitle(live, lead) {
  if (!live) return true;
  const lower = live.toLowerCase();
  const prog = lead?.program?.name?.toLowerCase();
  const key = lead?.program?.key?.toLowerCase();
  const isPath = /^[~/]|^[A-Za-z]:\\/.test((lead?.title ?? "").replace(/^[^\p{L}\p{N}~/]+/u, ""));
  return live === lead?.terminal || lower === prog || lower === key || isPath || live.includes("@");
}

function isTrivialShell(lead, lines) {
  if (!lead?.program?.shell) return false;
  if (lines.length >= 3) return false;
  return lines.every((line) => line.length < 48 && /[%$#>❯➜]\s*$/.test(line));
}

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
  const title = cleanTitle(lead.title);
  const folder = lead.cwd ? lead.cwd.split("/").filter(Boolean).slice(-2).join("/") : "";
  const trivial = isTrivialShell(lead, lines);
  const fingerprint = hashText([lead.program?.key ?? "", lead.branch ?? "", folder, title, tail].join("\n|\n"));

  return {
    tabId: tab.id,
    lead,
    program: lead.program?.name ?? "Terminal",
    title,
    folder,
    branch: lead.branch ?? "",
    tail,
    trivial,
    fingerprint,
  };
}

export function sanitizeLabel(raw) {
  const first = (raw ?? "")
    .split("\n")
    .map((line) => line.trim())
    .find((line) => line.length > 0 && !line.startsWith("```"));
  if (!first) return null;

  const cleaned = first
    .replace(/^[-*•\d.)\s]+/, "")
    .replace(/^["'`]+|["'`]+$/g, "")
    .replace(/[.!?:;]+$/, "")
    .replace(/\s+/g, " ")
    .trim();

  if (!cleaned || /^none$/i.test(cleaned) || /^(error|failed|sorry|cannot)\b/i.test(cleaned)) return null;
  if (cleaned.length <= MAX_LABEL_LEN) return cleaned;
  const cut = cleaned.slice(0, MAX_LABEL_LEN);
  const lastSpace = cut.lastIndexOf(" ");
  return (lastSpace > 12 ? cut.slice(0, lastSpace) : cut).trim();
}

export function heuristicLabel(ctx) {
  if (!isGenericTitle(ctx.title, ctx.lead)) return sanitizeLabel(ctx.title);
  if (ctx.branch && !DEFAULT_BRANCHES.has(ctx.branch)) {
    const shortBranch = ctx.branch.split("/").pop().replace(/[-_]+/g, " ");
    return sanitizeLabel(shortBranch);
  }
  return null;
}

function buildPrompt(ctx) {
  return [
    "You name terminal tabs for a developer workspace.",
    "Output ONLY a concise 2 to 4 word description (max 28 characters) of the specific work being done in this tab.",
    "Rules:",
    "- Plain text only: no quotes, no markdown, no bullets, no trailing punctuation, no explanation.",
    '- Focus on the actual task (examples: "Fix login test", "Herdr tab renamer", "Docker build debug", "Review auth PR").',
    "- If the terminal is only an idle shell with no real work yet, reply with exactly NONE.",
    "",
    `Program: ${ctx.program}`,
    `Folder: ${ctx.folder || "unknown"}`,
    `Git branch: ${ctx.branch || "none"}`,
    `Terminal title: ${ctx.title || "none"}`,
    "Recent output:",
    ctx.tail || "(empty)",
  ].join("\n");
}

async function runAgy(prompt) {
  const args = [
    "--model",
    AGY_MODEL,
    "--disable-slash-commands",
    "--output-format",
    "text",
    "--print-timeout",
    "20s",
    "-p",
    prompt,
  ];
  for (const bin of AGY_BINS) {
    try {
      const res = await exec(bin, args, { timeout: 25000 });
      if (res.code === 0 && res.stdout.trim()) return res.stdout;
    } catch {
      // Try next binary path or fall back to heuristic.
    }
  }
  return null;
}

export async function generateTabName(ctx) {
  const raw = await runAgy(buildPrompt(ctx));
  const aiLabel = sanitizeLabel(raw);
  return aiLabel ?? heuristicLabel(ctx);
}
