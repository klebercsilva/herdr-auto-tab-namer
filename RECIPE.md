# Auto Tab Namer

Automatically renames Herdr Desktop tabs with a concise 2 to 4 word description of the work happening inside each tab. It sits cleanly in the bottom-right corner of the status bar, reads recent terminal output through `herdr-core`, summarizes the task with Antigravity CLI (`agy`) and a local fallback, and never overwrites names you set manually.

![Auto Tab Namer](preview.png)

## What you see

- A single 28px-tall, 192px-wide horizontal strip docked to the right of `workspace-status` in the bottom status bar, using `theme().chrome` background, a 1px top `theme().border`, `11.8px` UI text in `theme().muted`, `10px` horizontal padding, and `8px` gap between controls.
- Left control (`auto-name-toggle`): a 20px-tall pill (`6px` horizontal padding, `4px` radius, `5px` gap) with either a 6px status dot (`theme().done` when enabled, `theme().dim` when disabled) or an 11px spinning `mods/workspace-chrome/spinner.svg` in `theme().working` while a scan is running, followed by `Auto-name` or `Auto-name off`.
- Right control (`auto-name-now`): a 20px-tall pill (`6px` horizontal padding, `4px` radius) showing `Rename` (`theme().muted`) or `Naming…` (`theme().dim`) while busy.
- Both controls highlight with `theme().hover` background and `theme().foreground` text on hover.

## How it behaves

- Automatic naming is enabled by default and persisted in `localStorage` (`auto_tab_namer.enabled`).
- Three seconds after startup and every 15 seconds thereafter, the mod scans non-settled tabs across all spaces, picking each tab's lead terminal pane (first agent pane, else focused pane, else first terminal pane).
- Tabs are auto-managed only when unnamed (`!tab.named`), still bearing a name this mod previously assigned, or still matching their lead program's default name. Manually renamed tabs are skipped by background scans.
- Fresh idle shells with fewer than 3 prompt-like lines are skipped during background scans.
- Each tab's context (program key, git branch, folder tail, cleaned title, and last 25 non-empty lines from `hc read --lines 40`) is hashed with `djb2`. Unchanged fingerprints and tabs checked within the last 45 seconds are skipped.
- Polling pauses automatically when `window()?.visible === false` and resumes on the next `render()` when the window is visible again.
- Clicking `Auto-name` toggles automatic naming on/off (triggering a scan when turned back on).
- Clicking `Rename` forces an immediate rename of the currently focused tab, even if manually named earlier; if no new description is detected, it posts an info toast (`notify`).
- Three Command Palette actions are registered via `mod.json`:
  - `Auto-name: Rename current tab` (`auto-tab-namer.rename-current`)
  - `Auto-name: Rename all tabs` (`auto-tab-namer.rename-all`)
  - `Auto-name: Toggle automatic tab naming` (`auto-tab-namer.toggle`)
- During scans, the status dot turns into a native `.spin(900)` spinner and the right button reads `Naming…`. Tabs are processed sequentially (single `this.busy` guard) so concurrent CLI calls never stack.

## Built from

- Mod folder: `mods/auto-tab-namer/` containing `mod.json`, `main.js`, and `namer.js`.
- Docking in a cloned `main` layout (`herdr-app do layout.clone '{"name":"main","as":"auto-tabs"}'`): replace the bottom `status` block with a 28px non-resizable `row` (`id: "status-bar"`) containing `workspace-status` (`weight: 1`) on the left and `auto-tab-namer` (`px: 192`) on the right.
- `herdr` imports used: `spaces`, `panes`, `focused`, `run`, `theme`, `window`, `checking`, `nextCommand`, `notify`, `exec`, `hc`.
- App commands called: `tab.rename { id, name }`.
- External programs executed:
  - `hc read --lines 40 <terminal>` (via `herdr`'s `hc()`) to read recent terminal text.
  - `agy --model gemini-3.8-flash-low --disable-slash-commands --output-format text --print-timeout 20s -p <prompt>` (via `exec()`, trying `agy` then `/opt/homebrew/bin/agy`, 25s timeout) to summarize work into a 2 to 4 word label (max 32 chars). Falls back to cleaned non-generic terminal title or non-default git branch name if `agy` is unavailable or returns `NONE`.
- Shipped asset reused: `mods/workspace-chrome/spinner.svg`.

## Watch out

- `init()` runs during `herdr-app check`: guard timers, command listeners, and scans with `if (checking()) return;` so checks never spawn `hc` or `agy`.
- Never reuse a `cx` across async or callback boundaries; always use the `cx` passed into `on_click`, `cx.timer.every`, `cx.timer.after`, and `cx.spawn`.
- `agy -p` consumes the immediately following argument as the prompt, so flags (`--model`, `--disable-slash-commands`, `--output-format`, `--print-timeout`) must precede `-p <prompt>`.
- `mods/auto-tab-namer` assumes `agy` is installed and authenticated for AI descriptions; without `agy`, it still works via the title/branch heuristic fallback.
- Shipped `layouts/main.json` is overwritten on Herdr startup; always dock this mod inside a personal cloned layout.

## Done when

- `herdr-app check ~/.config/herdr-app/mods/auto-tab-namer` exits 0 (`check passed`).
- `herdr-app status` reports `"errors": []` and the cloned layout is active.
- Opening or running work in an unnamed tab automatically updates its tab pill to a short 2 to 4 word task description without clobbering manually renamed tabs.
- Clicking `Auto-name` toggles between `Auto-name` and `Auto-name off`, and clicking `Rename` (or running `Auto-name: Rename current tab` from the palette) renames the active tab on demand.
- `herdr-app shot` confirms the status-bar controls align cleanly with `workspace-status` with no text clipping or overflow.
