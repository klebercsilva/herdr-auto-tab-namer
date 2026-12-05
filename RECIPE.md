# Auto Tab Namer

Automatically renames Herdr Desktop tabs with a concise Title Case description (ideally 2 to 3 words, max 4) of the work happening inside each tab. It sits cleanly in the bottom-right corner of the status bar, reads recent terminal output through `herdr-core`, summarizes the task using `agy`, `claude`, or `codex` (auto-detected or explicitly selected) with a local fallback, and never overwrites names you set manually.

![Auto Tab Namer](preview.png)

## What you see

- A single 28px-tall, 180px-wide horizontal strip docked to the right of `workspace-status` in the bottom status bar, using `theme().chrome` background, a 1px top `theme().border`, `11.5px` UI text in `theme().muted`, and `8px` horizontal padding.
- Single control (`auto-name-toggle`): a 20px-tall pill (`6px` horizontal padding, `4px` radius, `5px` gap) with either a 6px status dot (`theme().done` when enabled, `theme().dim` when disabled) or an 11px spinning `mods/workspace-chrome/spinner.svg` in `theme().working` while a scan is running, followed by `Auto Rename Tabs` (`theme().muted` when enabled, `theme().dim` when disabled). It highlights with `theme().hover` background and `theme().foreground` text on hover.
- Right-clicking `Auto Rename Tabs` opens a `284px`-wide native Herdr popup menu (`theme().popover` background) showing `Provider & Model` with `Auto` (showing the active tab's matched CLI/model or `Matches active CLI`) and each concrete provider (`agy`, `claude`, `codex`) with its model name and a `mods/workspace-chrome/check.svg` indicator on the selected mode.

## How it behaves

- Automatic naming is enabled by default (`localStorage` key `auto_tab_namer.enabled`); provider mode defaults to `props().provider ?? "auto"` and persists in `localStorage` (`auto_tab_namer.provider`).
- Three seconds after startup and every 20 seconds thereafter, the mod scans non-settled tabs across all spaces, picking each tab's lead terminal pane (first agent pane, else focused pane, else first terminal pane).
- Tabs are auto-managed only when unnamed (`!tab.named`), still bearing a name this mod previously assigned, or still matching their lead program's default name. Manually renamed tabs are skipped by background scans.
- Fresh idle shells with fewer than 3 prompt-like lines are skipped during background scans.
- Cost-saving activity & stability gates:
  - Already-named tabs have a 5-minute cooldown (`300s`); unnamed tabs use a 45s cooldown.
  - Idle/blocked agent tabs whose `changed_at`, `cwd`, and `branch` haven't changed since the last naming are skipped before calling `hc read`.
  - Volatile noise (timestamps, durations, spinners, percentages, token/cost statusline lines) is stripped before hashing `activityHash`.
  - Already-named tabs reuse their existing name without calling a model provider when the context (program/folder/branch) is unchanged and either token Jaccard similarity is `>= 0.55` or at least half of the current name's topic keywords still appear in recent output.
  - When a provider IS called for an already-named tab, the prompt includes the current tab name and instructs the model to reply `KEEP` if it still fits.
- Polling pauses automatically when `window()?.visible === false` and resumes on the next `render()` when the window is visible again.
- Left-clicking `Auto Rename Tabs` toggles automatic naming on/off (triggering a scan when turned back on).
- Right-clicking `Auto Rename Tabs` opens the `Provider & Model` menu (`Auto`, `agy`, `claude`, `codex` with models); choosing an entry applies it, closes the popup, and triggers a scan if enabled.
- In `auto` mode, the mod reads Herdr's live `agents()` (`agent.app` and `agent.program.key`) for each tab (`antigravity`/`agy` -> `agy`, `claude-code`/`claude` -> `claude`, `codex` -> `codex`) and tries that provider first before falling back to the remaining installed CLIs.
- Command Palette actions registered via `mod.json`:
  - `Auto-name: Toggle automatic tab naming` (`auto-tab-namer.toggle`)
  - `Auto-name: Cycle provider (auto / agy / claude / codex)` (`auto-tab-namer.cycle-provider`)
  - `Auto-name: Use provider <auto|agy|claude|codex>` (`auto-tab-namer.provider-<mode>`)
- During scans, the status dot turns into a native `.spin(900)` spinner. Tabs are processed sequentially (single `this.busy` guard) so concurrent CLI calls never stack.

## Built from

- Mod folder: `mods/auto-tab-namer/` containing `mod.json`, `main.js`, `scanner.js`, `storage.js`, `namer.js`, `activity.js`, and `providers.js`.
- Docking in a cloned `main` layout (`herdr-app do layout.clone '{"name":"main","as":"auto-tabs"}'`): replace the bottom `status` block with a 28px non-resizable `row` (`id: "status-bar"`) containing `workspace-status` (`weight: 1`) on the left and `auto-tab-namer` (`px: 180`) on the right.
- Optional `props`: `{ provider?: "auto" | "agy" | "claude" | "codex", models?: { agy?: string, claude?: string, codex?: string } }`.
- `herdr` imports used: `spaces`, `panes`, `agents`, `focused`, `run`, `theme`, `window`, `checking`, `nextCommand`, `props`, `exec`, `hc`, `home`, `openOverlay`, `closeOverlay`.
- App commands called: `tab.rename { id, name }`.
- External programs executed:
  - `hc read --lines 40 <terminal>` (via `herdr`'s `hc()`) to read recent terminal text.
  - Provider CLIs via `exec()` (in `auto` mode tried in order `agy` -> `claude` -> `codex`; stops on first successful response including `NONE`):
    - `agy --model gemini-3.8-flash-low --disable-slash-commands --output-format text --print-timeout 20s -p <prompt>` (25s timeout)
    - `claude --output-format text --no-session-persistence --tools "" --model haiku -p <prompt>` (25s timeout)
    - `codex exec --ephemeral --skip-git-repo-check --sandbox read-only -c model_reasoning_effort="low" --model gpt-6-luna -- <prompt>` (30s timeout)
  - Falls back to cleaned non-generic terminal title or non-default git branch name if no provider succeeds.
- Shipped assets reused: `mods/workspace-chrome/spinner.svg`, `mods/workspace-chrome/check.svg`.

## Watch out

- `init()` runs during `herdr-app check`: guard timers, command listeners, and scans with `if (checking()) return;` so checks never spawn `hc` or provider CLIs.
- Never reuse a `cx` across async or callback boundaries; always use the `cx` passed into `on_click`, `cx.timer.every`, `cx.timer.after`, and `cx.spawn`.
- Keep all flags before `-p <prompt>` for `agy` and `claude`, and place `--` before `<prompt>` for `codex exec` to prevent flag-parsing errors on prompts.
- When a provider exits 0 with `NONE` (idle shell), treat it as an authoritative answer rather than falling through to the next provider in `auto` mode.
- Shipped `layouts/main.json` is overwritten on Herdr startup; always dock this mod inside a personal cloned layout.

## Done when

- `node --test tests/*.test.mjs` passes all provider, activity, and name-reuse unit tests.
- `herdr-app check ~/.config/herdr-app/mods/auto-tab-namer` exits 0 (`check passed`).
- `herdr-app status` reports `"errors": []` and the cloned layout is active.
- Left-clicking `Auto Rename Tabs` toggles it and right-clicking opens the `Provider & Model` submenu cleanly without layout clipping or errors.
- `herdr-app shot` confirms the status-bar controls align cleanly with `workspace-status`.
