import { View, div, svg } from "gpui-kit";
import { h_flex } from "gpui-base";
import { spaces, panes, focused, run, theme, window, checking, nextCommand, notify, props, exec, hc, home } from "herdr";
import { isValidProviderMode, nextProviderMode, normalizeProviderMode } from "./providers.js";
import { scanTabs } from "./scanner.js";
import { createStore } from "./storage.js";

const POLL_INTERVAL_MS = 20_000;
const STARTUP_DELAY_MS = 3_000;
const TOAST_TIMEOUT_MS = 2_500;
const SPINNER_PERIOD_MS = 900;
const SPINNER_ASSET = "mods/workspace-chrome/spinner.svg";
const PROVIDER_CMD_PREFIX = "provider-";

function statusPill(id, t, { color, gap = 0, onClick }, ...children) {
  const el = h_flex()
    .id(id)
    .h(20)
    .px(5)
    .items_center()
    .rounded(4)
    .text_color(color)
    .hover((s) => s.bg(t.hover).text_color(t.foreground))
    .on_click(onClick);
  if (gap > 0) el.gap(gap);
  for (const child of children) el.child(child);
  return el;
}

export default class AutoTabNamer extends View {
  init(initialProps, cx) {
    const cfg = initialProps ?? props() ?? {};
    this.store = createStore({ defaultProvider: cfg.provider ?? "auto", logger: console });
    this.enabled = this.store.getEnabled();
    this.provider = this.store.getProvider();
    this.models = cfg.models && typeof cfg.models === "object" && !Array.isArray(cfg.models) ? cfg.models : {};
    this.lastProvider = null;
    this.records = this.store.loadRecords();
    this.binCache = new Map();
    this.busy = false;
    this.paused = false;
    this.pendingScan = null;
    this.timer = null;
    this.startupTimer = null;

    if (checking()) return;

    this.listenCommands(cx);
    this.startTimer(cx);
    this.startupTimer = cx.timer.after(STARTUP_DELAY_MS, (tickCx) => {
      this.startupTimer = null;
      if (this.enabled && window()?.visible !== false) this.requestScan(tickCx, { force: false });
    });
  }

  close() {
    this.timer?.cancel?.();
    this.timer = null;
    this.startupTimer?.cancel?.();
    this.startupTimer = null;
    this.pendingScan = null;
  }

  startTimer(cx) {
    this.timer?.cancel?.();
    this.paused = false;
    this.timer = cx.timer.every(POLL_INTERVAL_MS, (tickCx) => {
      if (window()?.visible === false) {
        this.paused = true;
        this.timer?.cancel?.();
        this.timer = null;
        return;
      }
      if (this.enabled) this.requestScan(tickCx, { force: false });
    });
  }

  listenCommands(cx) {
    cx.spawn(async (taskCx) => {
      for (;;) {
        try {
          const cmd = await nextCommand();
          this.handleCommand(cmd, taskCx);
        } catch (err) {
          console.warn(`[auto-tab-namer] command handler error: ${err instanceof Error ? err.message : String(err)}`);
        }
      }
    });
  }

  handleCommand(cmd, cx) {
    if (typeof cmd !== "string") return;
    switch (cmd) {
      case "toggle":
        this.toggle(cx);
        return;
      case "rename-current":
        this.renameCurrent(cx);
        return;
      case "rename-all":
        this.requestScan(cx, { force: true, notifySummary: true });
        return;
      case "cycle-provider":
        this.setProvider(nextProviderMode(this.provider), cx);
        return;
      default:
        if (cmd.startsWith(PROVIDER_CMD_PREFIX)) {
          const requested = cmd.slice(PROVIDER_CMD_PREFIX.length);
          if (isValidProviderMode(requested)) this.setProvider(requested, cx);
          else console.warn(`[auto-tab-namer] ignored unknown provider command: ${cmd}`);
        }
    }
  }

  toggle(cx) {
    this.enabled = !this.enabled;
    this.store.setEnabled(this.enabled);
    cx.notify();
    if (this.enabled) this.requestScan(cx, { force: false });
  }

  setProvider(mode, cx) {
    const next = normalizeProviderMode(mode);
    if (next === this.provider) return;
    this.provider = next;
    this.lastProvider = null;
    this.store.setProvider(next);
    cx.notify();
  }

  renameCurrent(cx) {
    const activeTabId = focused()?.tab;
    if (!activeTabId) return;
    this.requestScan(cx, { force: true, onlyTabId: activeTabId, manual: true });
  }

  notifyResult({ manual, notifySummary }, { renamedCount, failedCount }) {
    if (manual && renamedCount === 0) {
      const body = failedCount > 0
        ? "Provider failed or timed out. Check CLI auth or PATH."
        : "No new work description detected for this tab.";
      notify({ title: "Auto-name", body, level: failedCount > 0 ? "warning" : "info", timeout: TOAST_TIMEOUT_MS });
      return;
    }

    if (notifySummary) {
      const body = renamedCount > 0
        ? `Renamed ${renamedCount} ${renamedCount === 1 ? "tab" : "tabs"}.`
        : failedCount > 0
          ? "Provider failed or timed out. Check CLI auth or PATH."
          : "All eligible tabs are already up to date.";
      notify({ title: "Auto-name", body, level: renamedCount === 0 && failedCount > 0 ? "warning" : "info", timeout: TOAST_TIMEOUT_MS });
    }
  }

  requestScan(cx, options = {}) {
    const { force = false, onlyTabId = null, manual = false, notifySummary = false } = options;
    if (this.busy) {
      if (manual || force) this.pendingScan = { force, onlyTabId, manual, notifySummary };
      return;
    }

    this.busy = true;
    cx.notify();

    cx.spawn(async (taskCx) => {
      try {
        const result = await scanTabs({
          spacesFn: spaces,
          panesFn: panes,
          renameTabFn: (id, name) => run("tab.rename", { id, name }),
          hcFn: hc,
          execFn: exec,
          homeDir: home(),
          records: this.records,
          mode: this.provider,
          models: this.models,
          binCache: this.binCache,
          logger: console,
          force,
          onlyTabId,
          manual,
        });

        if (result.lastProvider) this.lastProvider = result.lastProvider;
        if (result.recordsDirty) this.store.saveRecords(this.records);
        this.notifyResult({ manual, notifySummary }, result);
      } catch (err) {
        console.warn(`[auto-tab-namer] scan failed: ${err instanceof Error ? err.message : String(err)}`);
      } finally {
        this.busy = false;
        const queued = this.pendingScan;
        this.pendingScan = null;
        taskCx.notify();
        if (queued) this.requestScan(taskCx, queued);
      }
    });
  }

  render(cx) {
    if (!checking() && this.paused && window()?.visible !== false) this.startTimer(cx);

    const t = theme();
    const dotColor = this.enabled ? t.done : t.dim;
    const providerLabel = this.provider === "auto" && this.lastProvider ? `auto:${this.lastProvider}` : this.provider;
    const indicator = this.busy
      ? svg(SPINNER_ASSET).size(11).flex_none().text_color(t.working).spin(SPINNER_PERIOD_MS)
      : div().size(6).rounded(3).bg(dotColor);

    return h_flex()
      .size_full()
      .px(6)
      .gap(4)
      .items_center()
      .justify_end()
      .bg(t.chrome)
      .border_t(1)
      .border_color(t.border)
      .text_size(11.5)
      .text_color(t.muted)
      .child(
        statusPill(
          "auto-name-toggle",
          t,
          { color: t.muted, gap: 4, onClick: (_e, clickCx) => this.toggle(clickCx) },
          indicator,
          this.enabled ? "Auto Rename Tabs" : "Auto Rename Tabs off"
        )
      )
      .child(
        statusPill(
          "auto-name-provider",
          t,
          { color: t.dim, onClick: (_e, clickCx) => this.setProvider(nextProviderMode(this.provider), clickCx) },
          providerLabel
        )
      )
      .child(
        statusPill(
          "auto-name-now",
          t,
          { color: this.busy ? t.dim : t.muted, onClick: (_e, clickCx) => this.renameCurrent(clickCx) },
          this.busy ? "Naming…" : "Rename"
        )
      );
  }
}
