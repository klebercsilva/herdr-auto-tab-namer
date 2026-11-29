# herdr-auto-tab-namer

A [Herdr Desktop](https://herdr.dev) mod that automatically renames tabs with a short 2 to 4 word description of the work being done in them.

![Auto Tab Namer](preview.png)

## Features

- **Automatic work summaries**: Reads recent terminal output via `herdr-core` (`hc read --lines 40`) and generates concise tab labels using Antigravity CLI (`agy` with `gemini-3.8-flash-low`), with a local title/branch heuristic fallback.
- **Respects manual names**: Tracks auto-assigned names in `localStorage` so tabs you rename yourself (`F2` or double-click) are never overwritten by background scans.
- **Low overhead**: Content fingerprinting (`djb2`), 45s per-tab cooldown, idle-shell skipping, sequential queue, and automatic pause when the window is hidden (`window()?.visible === false`).
- **Status-bar controls & Command Palette**:
  - Click `Auto-name` in the bottom-right status bar to toggle automatic renaming on/off.
  - Click `Rename` to immediately rename the active tab.
  - Command Palette actions: `Auto-name: Rename current tab`, `Auto-name: Rename all tabs`, and `Auto-name: Toggle automatic tab naming`.

## Requirements

- [Herdr Desktop](https://herdr.dev) (`herdr-app` + `herdr-core` / `hc`)
- [Antigravity CLI](https://antigravity.google) (`agy`) on your `PATH` (optional — falls back to terminal title and git branch heuristics if unavailable)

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
      "size": { "px": 192 },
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

## Customization

Edit constants at the top of `mods/auto-tab-namer/namer.js` and `mods/auto-tab-namer/main.js` to adjust:
- `AGY_MODEL` (default: `"gemini-3.8-flash-low"`)
- `POLL_INTERVAL_MS` (default: `15000`)
- `TAB_COOLDOWN_MS` (default: `45000`)
- `MAX_LABEL_LEN` (default: `32`)

## License

MIT — see [LICENSE](LICENSE).
