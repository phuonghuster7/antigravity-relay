# Antigravity Relay

<p align="center">
  <img src="resources/logo.png" alt="Antigravity Relay Logo" width="128" height="128" />
</p>

> Multi-account switching, dual-period quota monitoring, and automatic quota rotation for Antigravity IDE.

Antigravity Relay is a VS Code / Antigravity extension that manages multiple Google Antigravity accounts, monitors 5-hour sliding and 7-day weekly quotas in real time, supports seamless hot-switching without restarting the IDE, and automatically rotates to the highest-quota account when usage approaches a configured threshold.

## Key Features

- **Hot Account Switching (Zero IDE Restart)**: Updates IDE memory via internal IPC and synchronizes local credentials/databases in-place while keeping open windows and tabs intact (`hot` mode), with `safe` (manual restart) and `advanced` (full process restart) fallbacks.
- **Automatic Quota Rotation**: Polls the active account's quota on a configurable interval and automatically hot-switches to the highest-quota saved account once remaining quota drops to or below the threshold—deferring cleanly while any chat or agent task is running and switching immediately upon idle.
- **Dual-Window Quota Dashboard & Status Bar**: Displays 5-hour sliding and 7-day weekly quotas side by side across card and list views, backed by disk persistence for instant startup rendering and three-color status bar indicators.
- **Native Model Group Management**: Syncs official `quota_groups` from Google PA, supports custom group aliases, ordering, reference account selection, and ghost-group cleanup.
- **Local Token Usage Analytics**: Incrementally scans local `~/.gemini/antigravity` session logs with zero network overhead to report gross vs. billed tokens, cache hit rates, and per-model breakdowns across Today, Yesterday, Last 7 Days, and Last 30 Days.
- **OAuth & Refresh Token Sync**: Supports browser OAuth authorization, direct refresh-token login, single-token export, JSON batch export/import, and folder-based backup import (`antigravityRelay.importAccountsFromFolder`) for cross-device or local pool migration.
- **Cross-Platform Diagnostics**: Full Windows, macOS, and Linux support with environment diagnostics and switching logs (`%TEMP%/agy_relay_switch_*.log`).

## What's New in v1.1.1

- **Active Model Compaction**: Filters quota snapshots to active `agentModelSorts` models and deduplicates thinking-level variants (`-low`, `-medium`, `-high`, `-xhigh`, `-tiered-*`, `-sonar`) across both newly fetched snapshots and cached Dashboard cards/rows.

## What's New in v1.1.0

- **Dashboard Auto-Rotate Controls**: Configure `autoRotateQuota`, `autoRotateThreshold`, `autoRotateGroup`, and `autoRotatePollSeconds` directly inside the Dashboard **Auto-Rotate Relay** panel with instant global config persistence.
- **Live Waiting-Task Status**: Displays real-time auto-rotate state (`Active`, `Disabled`, `Waiting for task`, `Switching...`) and the most recent automatic switch timestamp and accounts.
- **Import Accounts from Backup Folder**: Added `antigravityRelay.importAccountsFromFolder` (and the **Import Folder...** Dashboard button) to import saved account JSON files and optional `model_groups.json` from any local backup folder without overwriting existing accounts.

## Commands

| Command | Description |
| --- | --- |
| `antigravityRelay.openDashboard` | Open the Antigravity Relay account management dashboard |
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

## Configuration

| Setting | Description | Default |
| --- | --- | --- |
| `antigravityRelay.autoRefreshInterval` | Automatic quota refresh interval in minutes (`1`-`60`). | `5` |
| `antigravityRelay.switchMode` | Switching mode: `hot`, `safe`, or `advanced`. | `"hot"` |
| `antigravityRelay.hotRestartLanguageServer` | Restart background language server / hub subprocess during `hot` switches. | `true` |
| `antigravityRelay.autoRotateQuota` | Automatically hot-switch when active quota drops to or below threshold. | `true` |
| `antigravityRelay.autoRotateThreshold` | Quota percentage threshold (`0`-`50%`) that triggers rotation. | `5` |
| `antigravityRelay.autoRotateGroup` | Model group monitored for auto-rotation (`auto`, `claude`, `gemini`). | `"auto"` |
| `antigravityRelay.autoRotatePollSeconds` | Active account poll interval in seconds (`15`-`300`). | `45` |
| `antigravityRelay.targetClient` | Target database(s) to sync (`all`, `ide`, `app_cli`). | `"all"` |
| `antigravityRelay.databasePathOverride` | Custom path to Antigravity IDE `state.vscdb`. | `""` |
| `antigravityRelay.antigravityExecutablePath` | Per-OS executable path overrides (`win32`, `darwin`, `linux`). | `{}` |
| `antigravityRelay.processWaitSeconds` | Process stop/start wait timeout in seconds (`5`-`60`). | `10` |

## Data & Logs

- Local extension state and account cache are stored in `~/.antigravity_relay` (override via `ANTIGRAVITY_RELAY_DATA_DIR`).
- Switch diagnostic logs are written to your system temp directory as `agy_relay_switch_*.log`.

## Installation

- **Extension ID**: `phuonghuster7.antigravity-relay`
- **Repository & Releases**: [https://github.com/phuonghuster7/antigravity-relay](https://github.com/phuonghuster7/antigravity-relay)

Install from a packaged `.vsix` release:

```bash
git clone https://github.com/phuonghuster7/antigravity-relay.git
cd antigravity-relay
npm install --omit=dev
npx @vscode/vsce package
code --install-extension antigravity-relay-1.1.1.vsix
```

For bug reports and feature requests, open an issue at [https://github.com/phuonghuster7/antigravity-relay/issues](https://github.com/phuonghuster7/antigravity-relay/issues).

## Packaging

```bash
npm run check
npx @vscode/vsce package
```

## License

[MIT](LICENSE) © Antigravity Relay Contributors
