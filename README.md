# herdr-auto-tab-namer

A [Herdr Desktop](https://herdr.dev) mod that automatically renames tabs with a concise Title Case description (ideally 2 to 3 words, max 4) of the work being done in them.

![Auto Tab Namer](preview.png)

## Features

- **Multi-provider AI naming**: Works with Antigravity CLI (`agy`), Claude Code (`claude`), and OpenAI Codex (`codex`), plus a local terminal-title and git-branch fallback when no CLI is available.
- **Context-aware auto or pinned provider**: Defaults to `auto`, which prioritizes the CLI running in the tab (`agy` for Antigravity, `claude` `haiku` for Claude Code, `codex` for Codex) and falls back to the remaining available CLIs (`agy` -> `claude` -> `codex`). Caches resolved binary paths (`PATH`, `~/.local/bin`, `/opt/homebrew/bin`, `/usr/local/bin`), fails over cleanly on timeouts without retrying duplicate paths, and can be pinned to any provider from the right-click menu or Command Palette.
- **Respects manual names**: Tracks auto-assigned names in `localStorage` and re-verifies live tab state right before renaming, so tabs renamed manually (`F2` or double-click) — even while a scan is in flight — are never overwritten or hijacked.
- **Cost-conscious & idle-aware**:
  - Skips inactive already-named agent tabs (`idle`/`blocked` with unchanged state, `cwd`, and git `branch`) without calling `hc read`.
  - Detects idle shells (including long and two-line prompts such as Starship/Powerlevel10k) and skips them during background scans.
  - Strips ANSI/control bytes and volatile statusline noise (timestamps, durations, spinners, percentages, telemetry bars) before hashing and prompting.
  - Reuses the existing tab name when context (`program`, `folder`, `branch`) is unchanged and token overlap or keyword match remains high, with cooldowns of 45s (unnamed), 60s (after provider failure), and 5m (already named).
  - Passes the current name with a `KEEP` rule and wraps terminal output in `<terminal_output>` delimiters.
  - Pauses polling while the window is hidden (`window()?.visible === false`), cleans up timers on `close()`, and uses non-persistent CLI flags (`--no-session-persistence`, `--ephemeral`).
- **Status-bar control & Command Palette**:
  - Automatic-only renaming via a single `Auto Rename Tabs` control in the bottom-right status bar:
    - **Left-click** to toggle automatic renaming on/off.
    - **Right-click** to open the **Provider & Model** menu (`Auto`, `agy`, `claude`, `codex` with each configured model; supports mouse click and `Up`/`Down`/`Enter`/`Esc`).
  - Command Palette actions: `Toggle automatic tab naming`, `Cycle provider`, and `Use provider <auto|agy|claude|codex>`.

## Supported Providers

| Provider | CLI invocation | Default model | Notes |
| --- | --- | --- | --- |
| `agy` | `agy --model <m> --disable-slash-commands --output-format text --print-timeout 20s -p <prompt>` | `gemini-3.8-flash-low` | Fast low-effort print mode |
| `claude` | `claude --output-format text --no-session-persistence --tools "" --model <m> -p <prompt>` | `haiku` | Disables tools and session history on disk |
| `codex` | `codex exec --ephemeral --skip-git-repo-check --sandbox read-only -c model_reasoning_effort="low" --model <m> -- <prompt>` | `gpt-6-luna` | Read-only ephemeral exec with low reasoning effort |

## Requirements

- [Herdr Desktop](https://herdr.dev) (`herdr-app` + `herdr-core` / `hc`)
- Any one of `agy`, `claude`, or `codex` installed (optional — falls back to non-generic terminal title or non-default git branch name if unavailable)

## Installation

### Option 1: Install via your Herdr agent (recommended)

This repository follows the [herdr.dev/mods](https://herdr.dev/mods) structure (`mods/auto-tab-namer/`, [RECIPE.md](RECIPE.md), and `preview.png`). Ask your coding agent inside Herdr:

> Install the Herdr mod from `https://github.com/klebercsilva/herdr-auto-tab-namer`

Your agent will inspect [RECIPE.md](RECIPE.md), copy `mods/auto-tab-namer/` into `~/.config/herdr-app/mods/`, dock it into a cloned layout, and validate it with `herdr-app check`. Note that this mod invokes `hc read` and local AI CLIs via `exec`.

### Option 2: Manual installation

1. Copy **only** `mods/auto-tab-namer` into your Herdr Desktop config folder (leave out `RECIPE.md`, `preview.png`, `tests/`, and `package.json`):

```sh
cp -R mods/auto-tab-namer ~/.config/herdr-app/mods/auto-tab-namer
```

2. Clone the shipped `main` layout (shipped layouts are overwritten on Herdr startup; `mod.json` uses `"place": "none"` so this mod docks inside the existing bottom status bar rather than adding a second bar):

```sh
herdr-app do layout.clone '{"name":"main","as":"auto-tabs"}'
```

3. In `~/.config/herdr-app/layouts/auto-tabs.json`, replace the bottom `status` block with a `row` hosting both `workspace-status` and `auto-tab-namer`:

```json
{
  "id": "status-bar",
  "type": "row",
  "size": { "px": 28 },
  "resizable": false,
  "children": [
    {
      "id": "status",
      "type": "block",
      "size": { "weight": 1 },
      "content": { "mod": "workspace-status" }
    },
    {
      "id": "tab-namer",
      "type": "block",
      "size": { "px": 180 },
      "content": { "mod": "auto-tab-namer" }
    }
  ]
}
```

4. Validate the mod:

```sh
herdr-app check ~/.config/herdr-app/mods/auto-tab-namer
herdr-app status
```

## Configuration

You can optionally configure the default provider and model overrides via layout `props` (pass `""` to omit `--model` for a provider):

```json
{
  "id": "tab-namer",
  "type": "block",
  "size": { "px": 180 },
  "content": {
    "mod": "auto-tab-namer",
    "props": {
      "provider": "claude",
      "models": {
        "agy": "gemini-3.8-flash-low",
        "claude": "haiku",
        "codex": "gpt-6-luna"
      }
    }
  }
}
```

## Module Layout

All runtime mod code lives under `mods/auto-tab-namer/` with zero external dependencies:

- `main.js` — GPUI status-bar view, timer/visibility lifecycle, command dispatch, and notifications
- `scanner.js` — Tab scan orchestration, cooldowns, live-state race checks, and ownership rules
- `namer.js` — Terminal context collection (`hc read`), prompt execution, and fallback selection
- `activity.js` — ANSI/noise stripping, token similarity, trivial-shell detection, directive parsing, Title Case formatting, and 4-word label sanitization
- `providers.js` — Provider registry (`agy`, `claude`, `codex`), binary path caching, and exec error classification
- `storage.js` — Safe `localStorage` persistence and stale-tab record pruning
- `mod.json` — Mod metadata (`place: "none"`) and Command Palette commands

## Tests & Validation

Run the mocked unit tests (no live CLI calls, Node built-in test runner):

```sh
npm test
```

Validate the mod with Herdr Desktop:

```sh
herdr-app check ./mods/auto-tab-namer
```

## License

MIT — see [LICENSE](LICENSE).
