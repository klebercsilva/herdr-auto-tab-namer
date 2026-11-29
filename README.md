# herdr-auto-tab-namer

A [Herdr Desktop](https://herdr.dev) mod that automatically renames tabs with a short 2 to 4 word description of the work being done in them.

![Auto Tab Namer](preview.png)

## Features

- **Multi-provider AI naming**: Works with Antigravity CLI (`agy`), Claude Code (`claude`), and OpenAI Codex (`codex`), plus a local title/branch heuristic fallback when no CLI is available.
- **Auto-detect or pin a provider**: Defaults to `auto` (tries `agy` -> `claude` -> `codex`), or switch directly to `agy`, `claude`, or `codex` from the status bar or Command Palette.
- **Respects manual names**: Tracks auto-assigned names in `localStorage` so tabs you rename yourself (`F2` or double-click) are never overwritten by background scans.
- **Cost-conscious & idle-aware**:
  - Skips inactive already-named agent tabs (`idle`/`blocked` with unchanged state/cwd/branch) without even calling `hc read`.
  - Strips volatile terminal noise (timestamps, elapsed durations, spinners, percentages, token/cost statuslines) before hashing activity.
  - Reuses the existing tab name whenever the task context is still relevant (same cwd/branch/program with high token overlap or matching topic keywords) and uses a 5-minute re-check cooldown for already-named tabs.
  - Passes the current name to the provider with a `KEEP` rule so the model avoids unnecessary churn even after real activity.
  - Pauses polling while the window is hidden (`window()?.visible === false`) and uses non-persistent CLI flags (`--no-session-persistence`, `--ephemeral`).
- **Status-bar controls & Command Palette**:
  - Click `Auto-name` in the bottom-right status bar to toggle automatic renaming on/off.
  - Click the provider pill (`auto`, `agy`, `claude`, `codex`) to cycle providers.
  - Click `Rename` to immediately rename the active tab.
  - Command Palette actions: `Rename current tab`, `Rename all tabs`, `Toggle automatic tab naming`, `Cycle provider`, and `Use provider <auto|agy|claude|codex>`.

## Supported Providers

| Provider | CLI invocation | Default model | Notes |
| --- | --- | --- | --- |
| `agy` | `agy --model <m> --disable-slash-commands --output-format text --print-timeout 20s -p <prompt>` | `gemini-3.8-flash-low` | Fast low-effort print mode |
| `claude` | `claude --output-format text --no-session-persistence --tools "" --model <m> -p <prompt>` | `haiku` | Disables tools and session history on disk |
| `codex` | `codex exec --ephemeral --skip-git-repo-check --sandbox read-only -c model_reasoning_effort="low" --model <m> -- <prompt>` | `gpt-6-luna` | Read-only ephemeral exec with low reasoning effort |

## Requirements

- [Herdr Desktop](https://herdr.dev) (`herdr-app` + `herdr-core` / `hc`)
- Any one of `agy`, `claude`, or `codex` on your `PATH` (optional — falls back to terminal title and git branch heuristics if none are available)

## Installation

1. Copy `mods/auto-tab-namer` into your Herdr Desktop config folder:

```sh
cp -R mods/auto-tab-namer ~/.config/herdr-app/mods/auto-tab-namer
```

2. Clone the shipped `main` layout (shipped layouts are overwritten on Herdr startup):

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
      "size": { "px": 256 },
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

You can optionally configure default provider and model overrides via layout `props`:

```json
{
  "id": "tab-namer",
  "type": "block",
  "size": { "px": 256 },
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

## Tests

Run the mocked unit tests (no live CLI calls):

```sh
node --test tests/*.test.mjs
```

## License

MIT — see [LICENSE](LICENSE).
