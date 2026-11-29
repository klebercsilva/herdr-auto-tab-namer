import { View, div, svg } from "gpui-kit";
import { h_flex } from "gpui-base";
import { spaces, panes, focused, run, theme, window, checking, nextCommand, notify, props } from "herdr";
import {
  existingNameStillFits,
  hasNamedAutoTitle,
  isAutoManaged,
  isInactiveAgentTab,
  pickLeadPane,
} from "./activity.js";
import { collectTabContext, generateTabName } from "./namer.js";
import { nextProviderMode, normalizeProviderMode } from "./providers.js";

const POLL_INTERVAL_MS = 20000;
const UNNAMED_TAB_COOLDOWN_MS = 45000;
const NAMED_TAB_COOLDOWN_MS = 300000;
const STORAGE_ENABLED_KEY = "auto_tab_namer.enabled";
const STORAGE_PROVIDER_KEY = "auto_tab_namer.provider";
const STORAGE_TABS_KEY = "auto_tab_namer.tabs";

export default class AutoTabNamer extends View {
  init(initialProps, cx) {
    const cfg = initialProps ?? props() ?? {};
    this.enabled = localStorage.getItem(STORAGE_ENABLED_KEY) !== "false";
    this.provider = normalizeProviderMode(localStorage.getItem(STORAGE_PROVIDER_KEY) ?? cfg.provider ?? "auto");
    this.models = cfg.models && typeof cfg.models === "object" ? cfg.models : {};
    this.lastProvider = null;
    this.records = this.loadRecords();
    this.busy = false;
    this.paused = false;

    if (checking()) return;

    this.listenCommands(cx);
    this.startTimer(cx);
    cx.timer.after(3000, (tickCx) => {
      if (this.enabled && window()?.visible !== false) this.scanTabs(tickCx, { force: false });
    });
  }

  loadRecords() {
    try {
      const parsed = JSON.parse(localStorage.getItem(STORAGE_TABS_KEY) ?? "{}");
      return parsed && typeof parsed === "object" && !Array.isArray(parsed) ? parsed : {};
    } catch {
      return {};
    }
  }

  saveRecords() {
    localStorage.setItem(STORAGE_TABS_KEY, JSON.stringify(this.records));
  }

  pruneRecords(liveTabIds) {
    let changed = false;
    for (const id of Object.keys(this.records)) {
      if (!liveTabIds.has(id)) {
        delete this.records[id];
        changed = true;
      }
    }
    if (changed) this.saveRecords();
  }

  startTimer(cx) {
    this.paused = false;
    this.timer = cx.timer.every(POLL_INTERVAL_MS, (tickCx) => {
      if (window()?.visible === false) {
        this.paused = true;
        this.timer?.cancel?.();
        this.timer = null;
        return;
      }
      if (this.enabled) this.scanTabs(tickCx, { force: false });
    });
  }

  listenCommands(cx) {
    cx.spawn(async (taskCx) => {
      for (;;) {
        const cmd = await nextCommand();
        if (cmd === "toggle") this.toggle(taskCx);
        else if (cmd === "rename-current") this.renameCurrent(taskCx);
        else if (cmd === "rename-all") this.scanTabs(taskCx, { force: true });
        else if (cmd === "cycle-provider") this.setProvider(nextProviderMode(this.provider), taskCx);
        else if (cmd.startsWith("provider-")) this.setProvider(cmd.slice("provider-".length), taskCx);
      }
    });
  }

  toggle(cx) {
    this.enabled = !this.enabled;
    localStorage.setItem(STORAGE_ENABLED_KEY, String(this.enabled));
    cx.notify();
    if (this.enabled) this.scanTabs(cx, { force: false });
  }

  setProvider(mode, cx) {
    const next = normalizeProviderMode(mode);
    if (next === this.provider) return;
    this.provider = next;
    this.lastProvider = null;
    localStorage.setItem(STORAGE_PROVIDER_KEY, next);
    cx.notify();
  }

  renameCurrent(cx) {
    const activeTabId = focused()?.tab;
    if (!activeTabId) return;
    this.scanTabs(cx, { force: true, onlyTabId: activeTabId, manual: true });
  }

  recordSnapshot(tab, ctx, name, now) {
    this.records[tab.id] = {
      name,
      activityHash: ctx.activityHash,
      tokens: ctx.tokens,
      changedAt: tab.changed_at ?? null,
      cwd: ctx.cwd,
      folder: ctx.folder,
      branch: ctx.branch,
      programKey: ctx.programKey,
      at: now,
    };
    this.saveRecords();
  }

  scanTabs(cx, { force = false, onlyTabId = null, manual = false } = {}) {
    if (this.busy) return;
    this.busy = true;
    cx.notify();

    cx.spawn(async (taskCx) => {
      let renamedCount = 0;
      try {
        const allSpaces = spaces();
        const allPanes = panes();
        const liveIds = new Set();

        for (const space of allSpaces) {
          for (const tab of space.tabs ?? []) {
            liveIds.add(tab.id);
            if (onlyTabId && tab.id !== onlyTabId) continue;
            if (!force && tab.settled) continue;

            const tabPanes = allPanes.filter((p) => p.tab === tab.id && p.terminal);
            const lead = pickLeadPane(tabPanes);
            if (!lead) continue;

            const record = this.records[tab.id];
            if (!manual && !isAutoManaged(tab, lead, record?.name)) continue;

            const alreadyNamed = hasNamedAutoTitle(tab, record);
            const cooldown = alreadyNamed ? NAMED_TAB_COOLDOWN_MS : UNNAMED_TAB_COOLDOWN_MS;
            if (!force && record?.at && Date.now() - record.at < cooldown) continue;
            if (!force && isInactiveAgentTab(tab, lead, record)) continue;

            const ctx = await collectTabContext(tab, tabPanes);
            if (!ctx) continue;
            if (!manual && ctx.trivial) continue;
            if (!force && record?.activityHash === ctx.activityHash) continue;

            const currentName = alreadyNamed ? tab.name : null;
            if (!force && currentName && existingNameStillFits(currentName, ctx, record)) {
              this.recordSnapshot(tab, ctx, currentName, Date.now());
              continue;
            }

            const { name: nextName, provider: usedProvider } = await generateTabName(ctx, {
              mode: this.provider,
              models: this.models,
              currentName: manual ? null : currentName,
            });
            if (usedProvider) this.lastProvider = usedProvider;

            const now = Date.now();
            if (nextName && nextName !== tab.name) {
              run("tab.rename", { id: tab.id, name: nextName });
              this.recordSnapshot(tab, ctx, nextName, now);
              renamedCount++;
            } else {
              this.recordSnapshot(tab, ctx, currentName ?? record?.name ?? tab.name, now);
            }
          }
        }

        if (!onlyTabId) this.pruneRecords(liveIds);
        if (manual && renamedCount === 0) {
          notify({ title: "Auto-name", body: "No new work description detected for this tab.", level: "info", timeout: 2500 });
        }
      } finally {
        this.busy = false;
        taskCx.notify();
      }
    });
  }

  render(cx) {
    if (!checking() && this.paused && window()?.visible !== false) this.startTimer(cx);

    const t = theme();
    const dotColor = this.enabled ? t.done : t.dim;
    const providerLabel = this.provider === "auto" && this.lastProvider ? `auto:${this.lastProvider}` : this.provider;

    return h_flex()
      .size_full()
      .px(10)
      .gap(6)
      .items_center()
      .justify_end()
      .bg(t.chrome)
      .border_t(1)
      .border_color(t.border)
      .text_size(11.8)
      .text_color(t.muted)
      .child(
        h_flex()
          .id("auto-name-toggle")
          .h(20)
          .px(6)
          .gap(5)
          .items_center()
          .rounded(4)
          .hover((s) => s.bg(t.hover).text_color(t.foreground))
          .on_click((_e, clickCx) => this.toggle(clickCx))
          .child(
            this.busy
              ? svg("mods/workspace-chrome/spinner.svg").size(11).flex_none().text_color(t.working).spin(900)
              : div().size(6).rounded(3).bg(dotColor)
          )
          .child(this.enabled ? "Auto-name" : "Auto-name off")
      )
      .child(
        div()
          .id("auto-name-provider")
          .h(20)
          .px(6)
          .flex()
          .items_center()
          .rounded(4)
          .text_color(t.dim)
          .hover((s) => s.bg(t.hover).text_color(t.foreground))
          .on_click((_e, clickCx) => this.setProvider(nextProviderMode(this.provider), clickCx))
          .child(providerLabel)
      )
      .child(
        div()
          .id("auto-name-now")
          .h(20)
          .px(6)
          .flex()
          .items_center()
          .rounded(4)
          .text_color(this.busy ? t.dim : t.muted)
          .hover((s) => s.bg(t.hover).text_color(t.foreground))
          .on_click((_e, clickCx) => this.renameCurrent(clickCx))
          .child(this.busy ? "Naming…" : "Rename")
      );
  }
}
