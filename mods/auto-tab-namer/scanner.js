import {
  existingNameStillFits,
  hasNamedAutoTitle,
  isAutoManaged,
  isInactiveAgentTab,
  pickLeadPane,
} from "./activity.js";
import { collectTabContext, generateTabName } from "./namer.js";
import { providerFromHerdrAgent } from "./providers.js";
import { pruneRecords } from "./storage.js";

export const UNNAMED_TAB_COOLDOWN_MS = 45_000;
export const NAMED_TAB_COOLDOWN_MS = 300_000;
export const FAILURE_RETRY_COOLDOWN_MS = 60_000;

export function indexPanesByTab(allPanes) {
  const byTab = new Map();
  for (const pane of allPanes ?? []) {
    if (!pane?.terminal || !pane.tab) continue;
    const list = byTab.get(pane.tab);
    if (list) list.push(pane);
    else byTab.set(pane.tab, [pane]);
  }
  return byTab;
}

export function indexAgentsByTab(allAgents) {
  const byTab = new Map();
  for (const agent of allAgents ?? []) {
    if (!agent?.tab) continue;
    const existing = byTab.get(agent.tab);
    if (!existing || (!existing.focused && agent.focused)) byTab.set(agent.tab, agent);
  }
  return byTab;
}

export function findLiveTab(allSpaces, tabId) {
  for (const space of allSpaces ?? []) {
    for (const tab of space.tabs ?? []) {
      if (tab.id === tabId) return tab;
    }
  }
  return null;
}

function collectLiveTabIds(allSpaces) {
  const ids = new Set();
  for (const space of allSpaces ?? []) {
    for (const tab of space.tabs ?? []) ids.add(tab.id);
  }
  return ids;
}

function cooldownFor(record, alreadyNamed) {
  if (record?.failed) return FAILURE_RETRY_COOLDOWN_MS;
  return alreadyNamed ? NAMED_TAB_COOLDOWN_MS : UNNAMED_TAB_COOLDOWN_MS;
}

export function createRecord(tab, ctx, name, now, { failed = false } = {}) {
  return {
    name: name ?? null,
    activityHash: ctx.activityHash,
    tokens: ctx.tokens,
    changedAt: tab.changed_at ?? null,
    cwd: ctx.cwd,
    folder: ctx.folder,
    branch: ctx.branch,
    programKey: ctx.programKey,
    at: now,
    failed: Boolean(failed),
  };
}

async function processTab(tab, shared, summary) {
  const {
    spacesFn,
    panesByTab,
    agentsByTab,
    renameTabFn,
    hcFn,
    execFn,
    homeDir,
    records,
    mode,
    models,
    binCache,
    nowFn,
    logger,
  } = shared;

  if (tab.settled) return;

  const lead = pickLeadPane(panesByTab.get(tab.id) ?? []);
  if (!lead) return;

  const record = records[tab.id];
  if (!isAutoManaged(tab, lead, record?.name)) return;

  const alreadyNamed = hasNamedAutoTitle(tab, record);
  if (record?.at && nowFn() - record.at < cooldownFor(record, alreadyNamed)) return;
  if (isInactiveAgentTab(tab, lead, record)) return;

  const ctx = await collectTabContext(tab, lead, { hcFn, logger });
  if (!ctx || ctx.trivial) return;
  if (!record?.failed && record?.activityHash === ctx.activityHash) return;

  const currentName = alreadyNamed ? tab.name : null;
  if (currentName && existingNameStillFits(currentName, ctx, record)) {
    records[tab.id] = createRecord(tab, ctx, currentName, nowFn(), { failed: false });
    summary.recordsDirty = true;
    return;
  }

  const preferredProvider = providerFromHerdrAgent(agentsByTab.get(tab.id) ?? lead);
  const result = await generateTabName(ctx, {
    mode,
    preferredProvider,
    models,
    currentName,
    homeDir,
    execFn,
    binCache,
    logger,
  });
  if (result.provider) summary.lastProvider = result.provider;
  if (result.failed) summary.failedCount++;

  const liveTab = findLiveTab(spacesFn(), tab.id);
  if (!liveTab) {
    if (records[tab.id]) {
      delete records[tab.id];
      summary.recordsDirty = true;
    }
    return;
  }
  if (!isAutoManaged(liveTab, lead, record?.name)) return;

  const now = nowFn();
  if (result.name && result.name !== liveTab.name) {
    renameTabFn(liveTab.id, result.name);
    records[liveTab.id] = createRecord(liveTab, ctx, result.name, now, { failed: false });
    summary.recordsDirty = true;
    summary.renamedCount++;
    return;
  }

  const ownedName = hasNamedAutoTitle(liveTab, record) ? liveTab.name : null;
  records[liveTab.id] = createRecord(liveTab, ctx, ownedName, now, { failed: result.failed });
  summary.recordsDirty = true;
}

export async function scanTabs({
  spacesFn,
  panesFn,
  agentsFn = () => [],
  renameTabFn,
  hcFn,
  execFn,
  homeDir = "",
  records,
  mode = "auto",
  models = {},
  binCache = null,
  nowFn = Date.now,
  logger = null,
}) {
  const targetTabs = (spacesFn() ?? []).flatMap((space) => space.tabs ?? []);
  const panesByTab = indexPanesByTab(panesFn());
  const agentsByTab = indexAgentsByTab(agentsFn());

  const summary = { renamedCount: 0, failedCount: 0, lastProvider: null, recordsDirty: false };
  const shared = {
    spacesFn,
    panesByTab,
    agentsByTab,
    renameTabFn,
    hcFn,
    execFn,
    homeDir,
    records,
    mode,
    models,
    binCache,
    nowFn,
    logger,
  };

  for (const tab of targetTabs) {
    await processTab(tab, shared, summary);
  }

  if (pruneRecords(records, collectLiveTabIds(spacesFn()))) {
    summary.recordsDirty = true;
  }

  return summary;
}
