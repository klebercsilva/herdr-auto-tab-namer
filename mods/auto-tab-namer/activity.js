const MAX_LABEL_LEN = 32;
const DEFAULT_BRANCHES = new Set(["main", "master", "develop", "dev", "HEAD"]);
const MAX_STORED_TOKENS = 80;
const SIMILARITY_KEEP_THRESHOLD = 0.55;

const STOP_WORDS = new Set([
  "a", "an", "and", "app", "are", "as", "at", "be", "build", "by", "check", "code", "create",
  "debug", "dev", "do", "edit", "file", "files", "fix", "for", "from", "get", "in", "into",
  "is", "it", "log", "logs", "make", "mod", "new", "of", "on", "or", "project", "refactor",
  "review", "run", "running", "script", "set", "setup", "show", "start", "tab", "task", "test",
  "tests", "the", "to", "update", "use", "verify", "with", "work",
]);

const VOLATILE_LINE_PATTERNS = [
  /^(?:model|ctx|total|cost|weekly|tokens?)\s*:/i,
  /\b(?:ctx|total|cost|weekly)\s*:\s*[\d.$%km]+/i,
  /^thought for \d/i,
  /^esc to cancel\b/i,
  /^[⠋⠙⠹⠸⠼⠴⠦⠧⠇⠏◐◓◑◒•·.…\s]+$/,
];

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

// Removes volatile counters, timestamps, and statusline metrics so idle screens hash identically.
export function stripVolatileNoise(lines) {
  return lines
    .filter((line) => !VOLATILE_LINE_PATTERNS.some((re) => re.test(line)))
    .map((line) =>
      line
        .replace(/\b\d{4}-\d{2}-\d{2}(?:[T ]\d{2}:\d{2}(?::\d{2})?)?\b/g, "")
        .replace(/\b\d{1,2}:\d{2}(?::\d{2})?(?:\s?[ap]m)?\b/gi, "")
        .replace(/\b\d+(?:\.\d+)?\s?(?:ms|s|m|h)\b/gi, "")
        .replace(/\b\d+(?:\.\d+)?%/g, "")
        .replace(/\$\d+(?:\.\d+)?/g, "")
        .replace(/\b\d+\/\d+\b/g, "")
        .replace(/[⠋⠙⠹⠸⠼⠴⠦⠧⠇⠏]/g, "")
        .replace(/\s+/g, " ")
        .trim()
    )
    .filter((line) => line.length > 0);
}

export function hashText(text) {
  let h = 5381;
  for (let i = 0; i < text.length; i++) h = ((h << 5) + h + text.charCodeAt(i)) >>> 0;
  return h.toString(36);
}

export function extractTokens(text, limit = MAX_STORED_TOKENS) {
  const seen = new Set();
  const matches = (text ?? "").toLowerCase().match(/[a-z][a-z0-9]{2,}/g) ?? [];
  for (const word of matches) {
    if (STOP_WORDS.has(word)) continue;
    seen.add(word);
    if (seen.size >= limit) break;
  }
  return [...seen];
}

export function tokenSimilarity(tokensA, tokensB) {
  if (!tokensA?.length || !tokensB?.length) return 0;
  const setA = new Set(tokensA);
  const setB = new Set(tokensB);
  let overlap = 0;
  for (const token of setA) {
    if (setB.has(token)) overlap++;
  }
  const union = setA.size + setB.size - overlap;
  return union === 0 ? 0 : overlap / union;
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

export function hasNamedAutoTitle(tab, record) {
  return Boolean(tab.named && record?.name && tab.name === record.name);
}

// Fast zero-subprocess check: skip already-named idle/blocked agent tabs with no state change.
export function isInactiveAgentTab(tab, lead, record) {
  if (!hasNamedAutoTitle(tab, record)) return false;
  if (!lead?.program?.agent) return false;
  if (tab.status === "working" || tab.status === "done") return false;
  return (
    tab.changed_at === (record.changedAt ?? null) &&
    (lead.cwd ?? "") === (record.cwd ?? "") &&
    (lead.branch ?? "") === (record.branch ?? "")
  );
}

// Decides whether an existing auto-generated tab name still accurately reflects current work.
export function existingNameStillFits(currentName, ctx, record) {
  if (!currentName || !record) return false;

  const hasStoredContext = record.programKey !== undefined || record.folder !== undefined || record.branch !== undefined;
  if (hasStoredContext) {
    const sameContext =
      (record.programKey ?? "") === (ctx.programKey ?? "") &&
      (record.folder ?? "") === (ctx.folder ?? "") &&
      (record.branch ?? "") === (ctx.branch ?? "");
    if (!sameContext) return false;
  }

  if (record.activityHash && record.activityHash === ctx.activityHash) return true;

  const similarity = tokenSimilarity(record.tokens, ctx.tokens);
  if (similarity >= SIMILARITY_KEEP_THRESHOLD) return true;

  const nameKeywords = extractTokens(currentName, 10);
  if (nameKeywords.length === 0) return false;

  const haystack = `${ctx.title} ${ctx.branch} ${ctx.stableText}`.toLowerCase();
  const matched = nameKeywords.filter((kw) => haystack.includes(kw)).length;
  return matched / nameKeywords.length >= 0.5;
}

export function isGenericTitle(live, lead) {
  if (!live) return true;
  const lower = live.toLowerCase();
  const prog = lead?.program?.name?.toLowerCase();
  const key = lead?.program?.key?.toLowerCase();
  const isPath = /^[~/]|^[A-Za-z]:\\/.test((lead?.title ?? "").replace(/^[^\p{L}\p{N}~/]+/u, ""));
  return live === lead?.terminal || lower === prog || lower === key || isPath || live.includes("@");
}

export function isTrivialShell(lead, lines) {
  if (!lead?.program?.shell) return false;
  if (lines.length >= 3) return false;
  return lines.every((line) => line.length < 48 && /[%$#>❯➜]\s*$/.test(line));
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

  if (!cleaned || /^(none|keep)$/i.test(cleaned) || /^(error|failed|sorry|cannot)\b/i.test(cleaned)) return null;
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

export function buildPrompt(ctx, { currentName = null } = {}) {
  const rules = [
    "- Plain text only: no quotes, no markdown, no bullets, no trailing punctuation, no explanation.",
    '- Focus on the actual task (examples: "Fix login test", "Herdr tab renamer", "Docker build debug", "Review auth PR").',
    "- If the terminal is only an idle shell with no real work yet, reply with exactly NONE.",
  ];
  if (currentName) {
    rules.push(`- Current tab name is "${currentName}". If it still reasonably describes the work, reply with exactly KEEP.`);
  }

  return [
    "You name terminal tabs for a developer workspace.",
    "Output ONLY a concise 2 to 4 word description (max 28 characters) of the specific work being done in this tab.",
    "Rules:",
    ...rules,
    "",
    `Program: ${ctx.program}`,
    `Folder: ${ctx.folder || "unknown"}`,
    `Git branch: ${ctx.branch || "none"}`,
    `Terminal title: ${ctx.title || "none"}`,
    "Recent output:",
    ctx.tail || "(empty)",
  ].join("\n");
}
