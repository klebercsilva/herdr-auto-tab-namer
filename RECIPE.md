# Auto Tab Namer

Automatically renames Herdr Desktop tabs with a concise 2 to 4 word description of the work happening inside each tab. It sits cleanly in the bottom-right corner of the status bar, reads recent terminal output through `herdr-core`, summarizes the task using `agy`, `claude`, or `codex` (auto-detected or explicitly selected) with a local fallback, and never overwrites names you set manually.

![Auto Tab Namer](preview.png)

## What you see

- A single 28px-tall, 304px-wide horizontal strip docked to the right of `workspace-status` in the bottom status bar, using `theme().chrome` background, a 1px top `theme().border`, `11.5px` UI text in `theme().muted`, `6px` horizontal padding, and `4px` gap between controls.
- Left control (`auto-name-toggle`): a 20px-tall pill (`5px` horizontal padding, `4px` radius, `4px` gap) with either a 6px status dot (`theme().done` when enabled, `theme().dim` when disabled) or an 11px spinning `mods/workspace-chrome/spinner.svg` in `theme().working` while a scan is running, followed by `Auto Rename Tabs` or `Auto Rename Tabs off`.
- Middle control (`auto-name-provider`): a 20px-tall pill (`5px` horizontal padding, `4px` radius, `theme().dim` text) displaying the active provider mode (`auto`, `auto:<active>`, `agy`, `claude`, or `codex`).
- Right control (`auto-name-now`): a 20px-tall pill (`5px` horizontal padding, `4px` radius) showing `Rename` (`theme().muted`) or `Naming…` (`theme().dim`) while busy.
- All three controls highlight with `theme().hover` background and `theme().foreground` text on hover.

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
- Clicking `Auto Rename Tabs` toggles automatic naming on/off (triggering a scan when turned back on).
- Clicking the provider pill cycles `auto` -> `agy` -> `claude` -> `codex` -> `auto`.
- Clicking `Rename` forces an immediate rename of the currently focused tab, even if manually named earlier; if no new description is detected, it posts an info toast (`notify`).
- Command Palette actions registered via `mod.json`:
  - `Auto-name: Rename current tab` (`auto-tab-namer.rename-current`)
  - `Auto-name: Rename all tabs` (`auto-tab-namer.rename-all`)
  - `Auto-name: Toggle automatic tab naming` (`auto-tab-namer.toggle`)
  - `Auto-name: Cycle provider (auto / agy / claude / codex)` (`auto-tab-namer.cycle-provider`)
  - `Auto-name: Use provider <auto|agy|claude|codex>` (`auto-tab-namer.provider-<mode>`)
- During scans, the status dot turns into a native `.spin(900)` spinner and the right button reads `Naming…`. Tabs are processed sequentially (single `this.busy` guard) so concurrent CLI calls never stack.

## Built from

- Mod folder: `mods/auto-tab-namer/` containing `mod.json`, `main.js`, `scanner.js`, `storage.js`, `namer.js`, `activity.js`, and `providers.js`.
- Docking in a cloned `main` layout (`herdr-app do layout.clone '{"name":"main","as":"auto-tabs"}'`): replace the bottom `status` block with a 28px non-resizable `row` (`id: "status-bar"`) containing `workspace-status` (`weight: 1`) on the left and `auto-tab-namer` (`px: 304`) on the right.
- Optional `props`: `{ provider?: "auto" | "agy" | "claude" | "codex", models?: { agy?: string, claude?: string, codex?: string } }`.
- `herdr` imports used: `spaces`, `panes`, `focused`, `run`, `theme`, `window`, `checking`, `nextCommand`, `notify`, `props`, `exec`, `hc`, `home`.
- App commands called: `tab.rename { id, name }`.
- External programs executed:
  - `hc read --lines 40 <terminal>` (via `herdr`'s `hc()`) to read recent terminal text.
  - Provider CLIs via `exec()` (in `auto` mode tried in order `agy` -> `claude` -> `codex`; stops on first successful response including `NONE`):
    - `agy --model gemini-3.8-flash-low --disable-slash-commands --output-format text --print-timeout 20s -p <prompt>` (25s timeout)
    - `claude --output-format text --no-session-persistence --tools "" --model haiku -p <prompt>` (25s timeout)
    - `codex exec --ephemeral --skip-git-repo-check --sandbox read-only -c model_reasoning_effort="low" --model gpt-6-luna -- <prompt>` (30s timeout)
  - Falls back to cleaned non-generic terminal title or non-default git branch name if no provider succeeds.
- Shipped asset reused: `mods/workspace-chrome/spinner.svg`.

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
- Clicking `Auto Rename Tabs`, the provider pill, and `Rename` works live without layout clipping or errors.
- `herdr-app shot` confirms the status-bar controls align cleanly with `workspace-status`.
