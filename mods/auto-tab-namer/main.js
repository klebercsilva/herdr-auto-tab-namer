import { View, div, svg } from "gpui-kit";
import { h_flex, v_flex } from "gpui-base";
import {
  spaces,
  panes,
  agents,
  focused,
  run,
  theme,
  window,
  checking,
  nextCommand,
  props,
  exec,
  hc,
  home,
  openOverlay,
  closeOverlay,
} from "herdr";
import {
  isValidProviderMode,
  listProviderOptions,
  nextProviderMode,
  normalizeProviderMode,
  providerFromHerdrAgent,
} from "./providers.js";
import { scanTabs } from "./scanner.js";
import { createStore } from "./storage.js";

const POLL_INTERVAL_MS = 20_000;
const STARTUP_DELAY_MS = 3_000;
const SPINNER_PERIOD_MS = 900;
const POPUP_WIDTH_PX = 284;

const SPINNER_ASSET = "mods/workspace-chrome/spinner.svg";
const CHECK_ASSET = "mods/workspace-chrome/check.svg";
const PROVIDER_CMD_PREFIX = "provider-";

export default class AutoTabNamer extends View {
  init(initialProps, cx) {
    const cfg = initialProps ?? props() ?? {};
    this.isPopup = Boolean(cfg.popup);

    if (this.isPopup) {
      this.popupProps = cfg;
      const options = listProviderOptions({ models: cfg.models, activeProvider: cfg.activeProvider });
      const currentIdx = options.findIndex((opt) => opt.mode === normalizeProviderMode(cfg.currentProvider));
      this.selectedIndex = currentIdx >= 0 ? currentIdx : 0;
      this.focusHandle = cx.focus_handle();
      if (!checking()) this.focusHandle.focus();
      return;
    }

    this.store = createStore({ defaultProvider: cfg.provider ?? "auto", logger: console });
    this.enabled = this.store.getEnabled();
    this.provider = this.store.getProvider();
    this.models = cfg.models && typeof cfg.models === "object" && !Array.isArray(cfg.models) ? cfg.models : {};
    this.lastProvider = null;
    this.records = this.store.loadRecords();
    this.binCache = new Map();
    this.busy = false;
    this.paused = false;
    this.timer = null;
    this.startupTimer = null;

    if (checking()) return;

    this.listenCommands(cx);
    this.startTimer(cx);
    this.startupTimer = cx.timer.after(STARTUP_DELAY_MS, (tickCx) => {
      this.startupTimer = null;
      if (this.enabled && window()?.visible !== false) this.requestScan(tickCx);
    });
  }

  close() {
    this.timer?.cancel?.();
    this.timer = null;
    this.startupTimer?.cancel?.();
    this.startupTimer = null;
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
      if (this.enabled) this.requestScan(tickCx);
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
    if (this.enabled) this.requestScan(cx);
  }

  setProvider(mode, cx) {
    const next = normalizeProviderMode(mode);
    if (next === this.provider) return;
    this.provider = next;
    this.lastProvider = null;
    this.store.setProvider(next);
    cx.notify();
    if (this.enabled) this.requestScan(cx);
  }

  detectFocusedProvider() {
    const focus = focused();
    const list = agents();
    const activeAgent =
      list.find((a) => a.focused) ??
      (focus?.agent ? list.find((a) => a.address === focus.agent) : null) ??
      (focus?.tab ? list.find((a) => a.tab === focus.tab) : null) ??
      null;
    return providerFromHerdrAgent(activeAgent);
  }

  openContextMenu() {
    openOverlay({
      mod: "auto-tab-namer",
      kind: "popup",
      at: "pointer",
      width: POPUP_WIDTH_PX,
      props: {
        popup: true,
        currentProvider: this.provider,
        activeProvider: this.detectFocusedProvider() ?? this.lastProvider,
        models: this.models,
      },
    });
  }

  chooseProvider(mode) {
    const overlayId = props()?.overlay;
    if (overlayId) closeOverlay(overlayId);
    run(`auto-tab-namer.${PROVIDER_CMD_PREFIX}${normalizeProviderMode(mode)}`);
  }

  requestScan(cx) {
    if (this.busy) return;
    this.busy = true;
    cx.notify();

    cx.spawn(async (taskCx) => {
      try {
        const result = await scanTabs({
          spacesFn: spaces,
          panesFn: panes,
          agentsFn: agents,
          renameTabFn: (id, name) => run("tab.rename", { id, name }),
          hcFn: hc,
          execFn: exec,
          homeDir: home(),
          records: this.records,
          mode: this.provider,
          models: this.models,
          binCache: this.binCache,
          logger: console,
        });

        if (result.lastProvider) this.lastProvider = result.lastProvider;
        if (result.recordsDirty) this.store.saveRecords(this.records);
      } catch (err) {
        console.warn(`[auto-tab-namer] scan failed: ${err instanceof Error ? err.message : String(err)}`);
      } finally {
        this.busy = false;
        taskCx.notify();
      }
    });
  }

  renderPopup() {
    const t = theme();
    const cfg = props() ?? this.popupProps ?? {};
    const current = normalizeProviderMode(cfg.currentProvider);
    const providers = listProviderOptions({ models: cfg.models, activeProvider: cfg.activeProvider });

    return v_flex()
      .id("auto-name-context-menu")
      .track_focus(this.focusHandle)
      .w_full()
      .min_h(0)
      .p(5)
      .bg(t.popover)
      .text_size(12.2)
      .on_key_down((e, keyCx) => {
        if (e.key === "down") this.selectedIndex = (this.selectedIndex + 1) % providers.length;
        else if (e.key === "up") this.selectedIndex = (this.selectedIndex + providers.length - 1) % providers.length;
        else if (e.key === "enter") this.chooseProvider(providers[this.selectedIndex]?.mode);
        else if (e.key === "escape" && cfg.overlay) closeOverlay(cfg.overlay);
        else return;
        keyCx.notify();
      })
      .child(
        div()
          .h(22)
          .px(8)
          .flex()
          .items_center()
          .text_size(10.5)
          .text_color(t.dim)
          .child("Provider & Model")
      )
      .children(
        providers.map((opt, idx) => {
          const active = opt.mode === current;
          const highlighted = idx === this.selectedIndex;
          return v_flex()
            .when(idx === 1, (el) => el.child(div().mx(6).my(3).h(1).bg(t.border)))
            .child(
              h_flex()
                .id(`provider-opt-${opt.mode}`)
                .h(31)
                .px(8)
                .gap(8)
                .rounded(6)
                .items_center()
                .justify_between()
                .text_color(active ? t.foreground : t.muted)
                .when(highlighted, (el) => el.bg(t.selected))
                .hover((s) => s.bg(t.hover).text_color(t.foreground))
                .on_click(() => this.chooseProvider(opt.mode))
                .child(
                  h_flex()
                    .gap(7)
                    .items_center()
                    .child(
                      active
                        ? svg(CHECK_ASSET).size(12).flex_none().text_color(t.accent)
                        : div().size(12).flex_none()
                    )
                    .child(div().text_color(t.foreground).child(opt.label))
                )
                .child(div().text_size(11).text_color(t.dim).child(opt.detail))
            );
        })
      );
  }

  render(cx) {
    if (this.isPopup) return this.renderPopup();
    if (!checking() && this.paused && window()?.visible !== false) this.startTimer(cx);

    const t = theme();
    const dotColor = this.enabled ? t.done : t.dim;
    const indicator = this.busy
      ? svg(SPINNER_ASSET).size(11).flex_none().text_color(t.working).spin(SPINNER_PERIOD_MS)
      : div().size(6).rounded(3).bg(dotColor);

    return h_flex()
      .size_full()
      .px(8)
      .items_center()
      .justify_end()
      .bg(t.chrome)
      .border_t(1)
      .border_color(t.border)
      .text_size(11.5)
      .text_color(t.muted)
      .child(
        h_flex()
          .id("auto-name-toggle")
          .h(20)
          .px(6)
          .gap(5)
          .items_center()
          .rounded(4)
          .text_color(this.enabled ? t.muted : t.dim)
          .hover((s) => s.bg(t.hover).text_color(t.foreground))
          .on_click((_e, clickCx) => this.toggle(clickCx))
          .on_mouse_down("right", (_e, rightCx) => {
            rightCx.stop_propagation();
            this.openContextMenu();
          })
          .child(indicator)
          .child("Auto Rename Tabs")
      );
  }
}
