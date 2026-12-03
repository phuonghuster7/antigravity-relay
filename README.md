<div align="center">
  <img src="resources/logo.png" alt="Antigravity Relay Logo" width="112" height="112" />
  <h1>Antigravity Relay</h1>
  <p><strong>Zero-downtime multi-account hot switching, dual-window quota monitoring, and task-aware auto-rotation for Antigravity IDE.</strong></p>

  <p>
    <a href="https://open-vsx.org/extension/phuonghuster7/antigravity-relay">
      <img src="https://img.shields.io/open-vsx/v/phuonghuster7/antigravity-relay?style=flat-square&label=Open%20VSX&color=3b82f6" alt="Open VSX Version" />
    </a>
    <a href="https://open-vsx.org/extension/phuonghuster7/antigravity-relay">
      <img src="https://img.shields.io/open-vsx/dt/phuonghuster7/antigravity-relay?style=flat-square&label=Downloads&color=10b981" alt="Open VSX Downloads" />
    </a>
    <a href="https://github.com/phuonghuster7/antigravity-relay/releases">
      <img src="https://img.shields.io/github/v/release/phuonghuster7/antigravity-relay?style=flat-square&label=Release&color=8b5cf6" alt="GitHub Release" />
    </a>
    <a href="LICENSE">
      <img src="https://img.shields.io/badge/License-MIT-f59e0b?style=flat-square" alt="MIT License" />
    </a>
  </p>

  <p>
    <a href="https://open-vsx.org/extension/phuonghuster7/antigravity-relay">Open VSX Registry</a> ·
    <a href="https://github.com/phuonghuster7/antigravity-relay/releases">Download VSIX</a> ·
    <a href="#how-it-works">How It Works</a> ·
    <a href="#configuration">Configuration</a> ·
    <a href="https://github.com/phuonghuster7/antigravity-relay/issues">Report Issue</a>
  </p>
</div>

---

## Overview

**Antigravity Relay** is an extension for **Antigravity IDE** and VS Code-compatible editors that keeps your AI coding sessions running uninterrupted across multiple Google Antigravity accounts. It tracks both **5-hour sliding** and **7-day weekly** quotas in real time, hot-swaps active credentials via internal IPC without restarting your IDE window, and automatically rotates away from exhausted (`<= 5%`, `0%`, or `429`) accounts once running agent tasks finish.

| Capability | What It Does |
| --- | --- |
| **Zero-Downtime Hot Switch** | Injects credentials + fires `antigravity.handleAuthRefresh` IPC while preserving open tabs, terminals, and editor state (`hot` mode), with `safe` and `advanced` fallbacks. |
| **Task-Aware Auto-Rotate** | Watches live `trajectorySummaries` state (`RUNNING` / `BUSY` / subagents). Never interrupts an active run—queues `Waiting for task` and switches immediately on `IDLE`. |
| **Compact Active Models** | Filters to live `agentModelSorts` models and deduplicates `-low`, `-medium`, `-high`, `-xhigh` variants into clean per-model quota cards. |
| **Auto-Rotate Relay Card** | Adjust auto-rotation settings, view live waiting/active status, see the last rotation event, and import backup account folders directly inside the Dashboard. |
| **Local Token Analytics** | Incrementally scans local `~/.gemini/antigravity` logs with zero network overhead to chart gross vs. billed tokens, cache hit rates, and per-model usage. |

---

## Installation

### 1. From Antigravity IDE Extensions Panel (Open VSX)

Available directly on the **[Open VSX Registry](https://open-vsx.org/extension/phuonghuster7/antigravity-relay)**:

1. Open Extensions in Antigravity IDE (`Ctrl+Shift+X`) and search for **`Antigravity Relay`** or **`phuonghuster7.antigravity-relay`**.
2. Or install via Quick Open (`Ctrl+P`):

```text
ext install phuonghuster7.antigravity-relay
```

3. Or install from CLI:

```powershell
antigravity-ide --install-extension phuonghuster7.antigravity-relay
```

### 2. From GitHub Releases (`.vsix`)

Download the latest `.vsix` package from **[GitHub Releases](https://github.com/phuonghuster7/antigravity-relay/releases)** and install:

```powershell
antigravity-ide --install-extension antigravity-relay-1.1.4.vsix
```

### 3. Build from Source

```bash
git clone https://github.com/phuonghuster7/antigravity-relay.git
cd antigravity-relay
npm install --omit=dev
npx @vscode/vsce package
```

---

## How It Works

```mermaid
flowchart LR
    A["Active Account Poll (default 45s)"] --> B{"Quota <= Threshold\nor 0% / 429?"}
    B -- "No" --> A
    B -- "Yes" --> C{"Agent Task Running?\n(trajectorySummaries)"}
    C -- "Busy" --> D["Show Waiting Indicator\nListen for IDLE"]
    D --> C
    C -- "Idle" --> E["Pick Highest-Quota\nValid Backup Account"]
    E --> F["Hot Switch (DB + CLI + IPC)\n& Show IDE Notification"]
```

---

## Key Features

- **Dual-Window Status Bar & Dashboard**: Side-by-side 5-hour sliding and 7-day weekly progress bars across Card and List views, persisted locally for instant startup rendering.
- **Anti-Crash & Anti-Bounce Guardrails**: Rate-limits backend subprocess restarts, enforces cooldowns between automatic rotations (`4m`) and exhausted/error candidates (`5m` / `15m`), and skips disabled accounts.
- **Native Model Group Management**: Syncs official `quota_groups`, supports custom aliases, ordering, reference account selection, and ghost-group cleanup.
- **Backup & Pool Import**: Supports browser OAuth, Refresh Token login, single/batch JSON export & import, and **Import Folder...** (`antigravityRelay.importAccountsFromFolder`) to merge saved account directories safely without overwriting existing accounts.
- **Cross-Platform Diagnostics**: Windows, macOS, and Linux support with environment checks and rotating switch logs (`%TEMP%/agy_relay_switch_*.log`).

---

## Configuration

Core settings can be edited directly in the **Dashboard → Auto-Rotate Relay** panel or in VS Code / Antigravity `settings.json`:

| Setting | Description | Default |
| --- | --- | --- |
| `antigravityRelay.autoRotateQuota` | Automatically hot-switch when active quota drops to or below threshold. | `true` |
| `antigravityRelay.autoRotateThreshold` | Percentage threshold (`0`–`50%`) that triggers auto-rotation. | `5` |
| `antigravityRelay.autoRotateGroup` | Monitored model group (`auto`, `claude`, `gemini`). | `"auto"` |
| `antigravityRelay.autoRotatePollSeconds` | Lightweight active-account poll interval in seconds (`15`–`300`). | `45` |
| `antigravityRelay.maxAutoRotatesPerHour` | Maximum automatic account rotations allowed per hour (`0` for unlimited). | `6` |
| `antigravityRelay.switchMode` | Switching strategy: `hot`, `safe`, or `advanced`. | `"hot"` |

<details>
<summary><strong>All Settings & Commands Reference</strong></summary>

### Additional Settings

| Setting | Description | Default |
| --- | --- | --- |
| `antigravityRelay.autoRefreshInterval` | Full quota refresh interval in minutes (`1`–`60`). | `5` |
| `antigravityRelay.hotRestartLanguageServer` | Restart background language server / hub subprocess during `hot` switches. | `true` |
| `antigravityRelay.targetClient` | Target database(s) to sync (`all`, `ide`, `app_cli`). | `"all"` |
| `antigravityRelay.databasePathOverride` | Custom path to Antigravity IDE `state.vscdb`. | `""` |
| `antigravityRelay.antigravityExecutablePath` | Per-OS executable path overrides (`win32`, `darwin`, `linux`). | `{}` |
| `antigravityRelay.processWaitSeconds` | Process stop/start wait timeout in seconds (`5`–`60`). | `10` |

### Commands (`Ctrl+Shift+P`)

| Command | Description |
| --- | --- |
| `antigravityRelay.openDashboard` | Open the Antigravity Relay dashboard |
| `antigravityRelay.addAccount` | Add a new account via OAuth |
| `antigravityRelay.switchAccount` | Switch to a saved account |
| `antigravityRelay.refreshAccounts` | Refresh account list |
| `antigravityRelay.refreshAccount` | Refresh quota for a specific account |
| `antigravityRelay.refreshAllAccounts` | Refresh quotas for all saved accounts |
| `antigravityRelay.loginWithToken` | Login directly using a Refresh Token |
| `antigravityRelay.exportToken` | Export a single account's Refresh Token |
| `antigravityRelay.batchExportTokens` | Export all saved account tokens as JSON |
| `antigravityRelay.batchImportTokens` | Import multiple account tokens from JSON |
| `antigravityRelay.importAccountsFromFolder` | Import saved accounts from a local backup folder |
| `antigravityRelay.refreshTokenStats` | Rescan local logs and refresh token usage stats |
| `antigravityRelay.diagnoseEnvironment` | Run environment, DB, and executable diagnostics |
| `antigravityRelay.openSwitchLogs` | Open the account switching logs directory |

</details>

---

## Data & Privacy

- Account index, cached quotas, and group preferences are stored locally in `~/.antigravity_relay` (override with `ANTIGRAVITY_RELAY_DATA_DIR`).
- Switch logs are stored locally in your system temp directory (`agy_relay_switch_*.log`).
- No telemetry or third-party analytics endpoints are used—requests communicate strictly with official Google OAuth / Cloud Code endpoints.

---

## Changelog

- **v1.1.4**: Added `onWebviewPanel:antigravityRelayDashboard` activation event, `switchAck`/`switchDone` handshake with `3.5s` stale-tab auto-recovery notice and `25s` timeout safety, duplicate-panel guard in `DashboardProvider.revive`, and a built-in `Antigravity Relay` OutputChannel.
- **v1.1.3**: Registered `WebviewPanelSerializer` (`DashboardProvider.revive`) so open Dashboard tabs stay responsive across Extension Host restarts, added instant `⏳ Switching...` button feedback, hardened `switchAccount` argument/error handling, and added explicit reload warning when backend restarts hit the safety rate limit.
- **v1.1.2**: Added reset-aware cache sorting (tracking 5h & weekly resets, skipping accounts still waiting for reset, and moving exhausted accounts to the end of the queue), early-stop single-probe candidate validation, randomized poll jitter (±20%), hourly rotation cap (`antigravityRelay.maxAutoRotatesPerHour`), and staggered sequential `refreshAllAccounts`.
- **v1.1.1**: Published to Open VSX (`phuonghuster7.antigravity-relay`), added active `agentModelSorts` filtering and thinking-level variant compaction (`-low`/`-medium`/`-high`/`-xhigh`) across fetcher and Dashboard views.
- **v1.1.0**: Added in-Dashboard **Auto-Rotate Relay** controls, live `Waiting for task` status + last rotation history, and **Import Folder...** backup account merger.
- **v1.0.0**: Standalone release with zero-downtime `hot` switch, task-aware auto-rotation, dual-window quota bars, and local token analytics.

---

## License

[MIT](LICENSE) © Antigravity Relay Contributors
