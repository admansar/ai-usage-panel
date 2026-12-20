# AI Usage Panel

AI Usage Panel is a GNOME Shell extension (**v4**, GNOME Shell **46–51**) that puts your AI quotas and spending in the top bar. Click the meters to open a card-based dropdown with every reported window, progress bars, reset countdowns, and quick actions.

[Overview](#overview) · [Requirements & providers](#requirements--providers) · [Install](#install) · [Using it](#using-it) · [Preferences](#preferences) · [How it works](#how-it-works)

## Overview

### Top bar

![GNOME top bar in default Lowest remaining view showing Claude at 18% 5h in orange, Codex at 61% wk, and Google Antigravity grouped with Gem at 42% 5h and C+G at 0% wk in red](screenshots/top-bar.png)

*Default v4 top bar in GNOME Shell 51 (example data): lowest remaining window per provider, with Google Antigravity grouped by model group.*

Each provider meter pairs its SVG logo with a colored progress ring, remaining percentage (or spending figure), and short window tag (`5h`, `wk`, `mo`). Provider names are hidden by default to keep the top bar compact. By default, each meter shows the active window with the lowest remaining percentage—or the first active window if a provider reports only spending or unlimited quotas. When Google Antigravity reports multiple model groups, its slots sit inside a subtle pill with short group badges (`Gem`, `Gem Pro`, `C+G`) and distinct group colors, with Gemini groups first and the Antigravity logo on the first slot.

### Split 5-hour and weekly rings

![GNOME top bar in 5-hour and weekly split-ring view showing Claude at 18% 5h · 72% wk, Codex at 86% 5h · 61% wk, and Google Antigravity with split rings for Gem and C+G](screenshots/top-bar-split.png)

*5-hour and weekly view with split rings in GNOME Shell 51 (example data): upper half is 5-hour, lower half is weekly.*

When **5-hour and weekly** is selected (globally or per provider) with rings enabled and both 5-hour and weekly windows allowed in the top bar, compatible providers automatically switch to a split ring around one logo:

- The **upper half** is always the 5-hour window (fills clockwise from 9 o'clock); the **lower half** is always the weekly window (fills clockwise from 3 o'clock, slightly softer), regardless of the order the provider reports them in.
- Small 4 px midline gaps at 3 and 9 o'clock separate the halves. Values appear on one line, five-hour first (`18% 5h · 72% wk`), and each half carries its own warning color and tag toggle.
- Non-standard durations (such as custom Codex windows) and spending-only meters keep standard rings. Multi-group Google Antigravity gives each qualifying model group its own split ring (with the logo on the first slot).

#### Top-bar indicators

| What you see | What it means |
| --- | --- |
| `5h`, `wk`, `mo` | Five-hour, weekly, and monthly window tags. Antigravity can also show short model-group badges (`Gem`, `Gem Pro`, `C+G`). |
| Orange, red, or `!` | Orange: at or below the low threshold (default **20%**). Red: **0%** left. On a split ring, a low half uses a thicker arc. When percentages are hidden, `!` marks low quotas. |
| Grayscale logo | Every displayed numeric window is **0%** remaining (with exhausted-logo styling on). Unlimited and waiting windows do not count. Also applies to the dropdown card icon. |
| `Unlimited` or dashed ring | Unlimited quota (8 dashes on a standard ring; 4 dashes on a split half when dashed unlimited rings are on, solid otherwise). |
| Short sliver on a split half | Any positive quota (> 0%) draws at least a 2 px sliver so it never looks exhausted. Values (`<1%` below 1%), warnings, and ranking keep the real percentage. |
| Two end marks on a split half | **0%** left on that half—red when top-bar low-quota marks are on, gray otherwise. |
| Single centered dash on a split half | That window passed its reset or was omitted from one report. Its value shows `—` until refreshed; a second consecutive report missing a window reverts to a standard ring. |
| `~` | A refresh failed and the last successful reading is older than two refresh intervals (not added to waiting split halves). |
| `$3.00 spent` | Spending-only figure when a provider reports no percentage cap. |
| `—` | No quota value is available for the selected view. |
| `+N` | Crowded top-bar layout moved `N` providers into the dropdown. |
| `⋯` | Empty indicator that keeps the dropdown reachable. |

### Dropdown

![Expanded AI Usage Panel dropdown in GNOME Shell 51 showing header with 3 active status and Refresh and Preferences icon buttons, plus Claude, Codex, and Google Antigravity cards with colored dots, progress bars, and reset countdowns](screenshots/dropdown.png)

*v4 dropdown in GNOME Shell 51 (example data): header actions, provider cards, per-window progress bars, warning colors, and reset countdowns.*

- **Header:** Shows **AI Usage**, a live status line (`3 active`, `Checking quotas…`, `Refresh in …`, `Manual refresh`, or `No providers enabled`), and circular icon buttons for **Refresh usage** and **Preferences**.
- **Provider cards:** Each signed-in provider has a rounded card with its 16 px icon and wall-clock **Updated** age (which accounts for time spent suspended).
- **Window rows:** Each visible window shows a colored status dot, full window label, bold value (with optional `left` suffix and orange/red warning colors), a rounded progress bar for numeric quotas, and local reset time and countdown when reported. Budgeted spending providers (Cursor with a cap, OpenRouter with a budget) also show the remaining dollar amount underneath.
- **States & filtering:** Date-only resets appear without a countdown. Expired cached windows show `—` and **Waiting for updated quota**. Dropdown window filters work independently of the top bar, and **Signed-out providers** can optionally list signed-out accounts and missing CLIs.

## Requirements & providers

Use **GNOME Shell 46 through 51** and **Python 3.10 or later**:

```sh
gnome-shell --version
python3 --version
gnome-extensions version
```

Only install and sign into the providers you plan to monitor. **Claude**, **Codex**, and **Google Antigravity** are enabled on a fresh install; **GitHub Copilot**, **Cursor team spending**, and **OpenRouter** can be enabled in **Preferences → Providers**.

| Provider | Account setup | What the panel can show |
| --- | --- | --- |
| **Claude Code** | Sign in with Claude Code on Linux (`~/.claude/.credentials.json` or `$CLAUDE_CONFIG_DIR`). [Claude Code setup](https://code.claude.com/docs/en/setup) | `5-hour window` and `Weekly window` remaining percentages and reset times when Anthropic reports them. |
| **Codex** | Install the `codex` CLI and run `codex login` with your ChatGPT account (`codex login status` verifies it). [Codex App Server reference](https://github.com/openai/codex/blob/main/codex-rs/app-server/README.md) | Primary and secondary account rate limits; window labels follow the durations Codex reports. |
| **Google Antigravity** | Install Antigravity CLI **1.5.22+** and run `agy login` (`agy usage --json` confirms quota output). [Antigravity usage docs](https://antigravity.google/docs/cli/commands/usage/) | Remaining quota and reset times for every model group and bucket returned by the CLI. |
| **GitHub Copilot** | Install the GitHub CLI and run `gh auth login --hostname github.com`. [GitHub CLI sign-in](https://cli.github.com/manual/gh_auth_login) | Available Copilot quota categories (`AI credits`, `Premium interactions`, `Chat`, `Completions`, numeric or `Unlimited`), which vary by account. |
| **Cursor team spending** | Obtain a team admin API key from the Cursor dashboard and enter both the key and exact team member email under **Preferences → Credentials**. [Cursor Admin API docs](https://cursor.com/docs/account/teams/admin-api) | Remaining on-demand budget (`%` + `$ left`) when a per-user/monthly cap is set, or on-demand spending (`$ spent`) for the current cycle. |
| **OpenRouter** | Add an OpenRouter API key under **Preferences → Credentials**. [OpenRouter authentication docs](https://openrouter.ai/docs/api_reference/authentication) | `Effective spending budget`, `API key spending limit` (`%` + `$ left`), or `This month's API usage` (`$ spent`, `mo` tag), in that priority order. |

For **Cursor** or **OpenRouter**, you also need a desktop keyring and libsecret GObject bindings (on Debian/Ubuntu: `sudo apt install gir1.2-secret-1`).

## Install

This repository tree is **v4** (`version: 4`, GNOME Shell **46–51**).

### Install and enable with curl

Run this in a terminal on your GNOME desktop. It downloads the installer before running it, installs the current version for your user, and enables it. No Git clone or `sudo` needed. You need curl, Python 3.10+, and the `gnome-extensions` and `glib-compile-schemas` commands. [Review the installer](install.sh) before running it.

```sh
( installer=$(mktemp) && trap 'rm -f -- "$installer"' EXIT && curl -q -fsSL --proto '=https' --proto-redir '=https' -o "$installer" https://raw.githubusercontent.com/admansar/ai-usage-panel/main/install.sh && sh "$installer" )
```

If GNOME needs to reload the extension after a fresh install or upgrade, sign out and back in. If you have disabled user extensions globally, turn them back on in the Extensions app, then follow [Enable and open Preferences](#enable-and-open-preferences). The installer does not restart your session or sign you in to any provider. To update later, run the same command.

> **Older `v1.0.0` release:** The downloadable asset on [GitHub Releases](https://github.com/admansar/ai-usage-panel/releases) targets **GNOME Shell 50 only** and predates the v4 design shown here. Use the curl installer above or build from source to get v4.

### Build and install v4 from source

Run from the repository root (`gnome-extensions install` automatically compiles the bundled GSettings schema):

```sh
gnome-extensions pack --extra-source=collector.py --extra-source=providers.js \
  --extra-source=secrets.js --extra-source=format.js --extra-source=icons \
  --extra-source=README.md --extra-source=screenshots --extra-source=LICENSE .
gnome-extensions install --force ai-usage-panel@admansar.github.com.shell-extension.zip
```

*(Pass `--force` to `gnome-extensions pack` if overwriting an existing ZIP in the directory.)*

### Install a release ZIP

If a matching v4 release asset (`ai-usage-panel@admansar.github.com.shell-extension.zip`) is published on [GitHub Releases](https://github.com/admansar/ai-usage-panel/releases), download it and run:

```sh
gnome-extensions install --force ai-usage-panel@admansar.github.com.shell-extension.zip
```

### Enable and open Preferences

If GNOME does not find or reload the extension immediately after installing or upgrading, sign out of GNOME and sign back in. Then enable it and open Preferences (or use the GNOME Extensions app):

```sh
gnome-extensions enable ai-usage-panel@admansar.github.com
gnome-extensions prefs ai-usage-panel@admansar.github.com
```

Once the indicator appears, you can also open Preferences from the gear button in the dropdown header.

## Using it

1. Open **Preferences → Providers** to enable and order your providers. For Cursor or OpenRouter, add credentials on **Preferences → Credentials** and click each field's apply button.
2. Wait a moment for the first automatic check (or click the refresh button in the dropdown header when **Automatic refresh** is off).
3. Click the meters in GNOME's top bar (on the left by default) to inspect all windows, progress bars, and reset times.
4. Click the circular refresh button in the dropdown header for an on-demand reading. While a check is running or cooling down, the header status shows when refresh will be ready again.

**If the top bar is empty:** open Preferences from the Extensions app and confirm at least one provider is enabled and signed in. Enable **Top Bar → Layout → Keep a top-bar indicator when empty** to keep `⋯` reachable, and **Dropdown → Details → List signed-out providers in dropdown** to surface missing sign-ins or missing CLIs. For Cursor, verify both the saved admin key and exact member email. For Claude Code, reopen the CLI to renew an expired sign-in.

## Preferences

![AI Usage Panel Preferences window in GNOME Shell 51 showing all five pages, Default quota view, and all six providers with reorder buttons and enable switches](screenshots/preferences.png)

*v4 Preferences in GNOME Shell 51: built-in search, five settings pages, Default quota view, and provider ordering/overrides.*

Use the **Search** button in the top-left of the header bar to find any setting across all five pages.

### Providers

- **Quota view — Default quota view:** Defaults to **Lowest remaining**. Choices: `Lowest remaining`, `First active window`, `5-hour window`, `Weekly window`, and `5-hour and weekly`. Displays a warning subtitle if a chosen 5-hour or weekly window is hidden under **Top Bar → Windows**.
- **Providers:** Toggle providers on or off and reorder them with the up/down buttons. Initial order is **Claude → Codex → Google Antigravity → GitHub Copilot → Cursor team spending → OpenRouter**. This order applies to the top bar, dropdown, and tie-breaking in crowded-bar ranking. Expand any enabled provider row to override its quota view (or inherit `Default quota view`); overrides still follow the top bar's window filters and fallback.

### Top Bar

| Group | Controls and defaults |
| --- | --- |
| **Layout** | **Top-bar position:** `Left` (default), `Center`, `Right`. **Show provider names in top bar:** off. **Hide top-bar names when crowded:** off (hides names at 4+ displayed meters, keeping a name if it is the meter's only visible element). **Show only the lowest providers in top bar:** off (keeps the lowest **2** via **Providers to keep when crowded**, range **1–5**, replacing the rest with `+N`; non-numeric providers rank last and ties follow provider order). **Keep a top-bar indicator when empty:** off (still appears automatically when signed-in meters have nothing to draw, or when automatic refresh is off and a provider is enabled). |
| **Windows** | **Top-bar quota fallback:** `Lowest remaining` (default), `First active window`, or `Show —` when a 5-hour or weekly view finds none of its requested windows (respects active filters). Independent switches for **Show 5-hour window**, **Show weekly window**, and **Show other windows** (monthly windows, Copilot categories, spending budgets)—all on by default. |
| **Meter** | **Show logos**, **Show quota rings**, **Show percentages** (also `Unlimited`), **Show spending**, **Gray out exhausted logos**, and **Dash unlimited quota rings** are on by default. **Ring size (px):** **22** (range **16–28** logical px; needs rings). **Logo size (px):** **14** (range **8–28** logical px; needs logos; capped inside rings, and capped at `ring − 8` px inside split rings so warning strokes never resize the logo). **Compact spending in top bar:** off (omits the ring on spend-only meters). |
| **Labels** | **Show window tags in top bar:** on (`5h`, `wk`, `mo`), with individual switches for **5h**, **wk**, and **mo** (all on; require the master switch). **Show Antigravity model group in top bar:** off (requires the master switch for single-group Antigravity; when Antigravity reports multiple groups, short badges such as `Gem` and `C+G` stay visible whenever values, spending, rings, or tags are shown). Screen readers always announce full selected window names. |
| **Warnings** | **Mark low quotas in top bar:** on (orange at or below threshold, red at 0%, thicker arc and red end marks on split rings, `!` when percentages are hidden). **Low quota threshold (top bar and dropdown):** **20%** (range **1–99%**; shared with Dropdown, active when either warning switch is on). **Mark stale data in top bar:** on (`~` after a failed refresh when older than two refresh intervals). |

### Dropdown

| Group | Controls and defaults |
| --- | --- |
| **Windows** | Independent switches for **Show 5-hour window**, **Show weekly window**, and **Show other windows**—all on by default. |
| **Details** | **Show window names** (on; when off, non-Antigravity rows sort 5-hour → weekly → other), **Show percentages** (on; also controls `Unlimited` and progress bars), **Show spending** (on; spend-only figures and remaining dollar lines under budgeted percentages), **Label dropdown percentages “left”** (on; needs percentages), **Show reset countdown** (on; needs reported reset time), **Show reset date and time** (on), **Show data age** (on), **Show refresh errors** (on), **List signed-out providers in dropdown** (off; includes missing CLIs while keeping them out of the top bar), and **Show refresh cooldown text** (on). |
| **Warnings** | **Mark low quotas in dropdown:** on (orange at or below threshold, red at 0%; independent of the top-bar warning). Shares **Low quota threshold (top bar and dropdown)** (**20%**, range **1–99%**). |

### Refresh

| Control | Default | Behavior |
| --- | --- | --- |
| **Automatic refresh** | On | Polls enabled providers while the screen is active and unlocked. When off, an empty top bar still shows `⋯` if a provider is enabled so you can trigger manual checks. |
| **Refresh interval (seconds)** | `180` | Time between automatic quota checks, **30 to 86,400** seconds (requires Automatic refresh). |
| **Manual refresh cooldown (seconds)** | `10` | Minimum time between manual checks per provider, **0 to 86,400** seconds. `0` disables the local cooldown; provider-requested delays still apply. |

Upgrading from an older version automatically migrates a custom legacy `refresh-minutes` interval into `refresh-seconds`, and carries over an explicitly disabled top-bar low-quota switch once to initialize the dropdown warning.

### Credentials

- **API Keys:** Configure **Cursor team member email** (stored in GSettings), **Cursor key**, and **OpenRouter key** (stored in the desktop keyring via `libsecret`). Apply the Cursor email and key separately. Enter and apply a new key to replace it, or click **Remove** to delete it from the keyring.

## How it works

When a check is due, the extension launches the bundled `collector.py` helper for each enabled provider, keeps the latest reports and provider backoff deadlines in memory (preserved across lock-screen disable/enable cycles within the same Shell session), and renders the top bar and dropdown using `format.js`. Display preferences and the Cursor member email are stored in GSettings (`org.gnome.shell.extensions.ai-usage-panel`).

### Provider integrations

- **Claude Code:** Reads the local Claude Code OAuth token (`${CLAUDE_CONFIG_DIR:-~/.claude}/.credentials.json`) and requests `https://api.anthropic.com/api/oauth/usage` (undocumented endpoint).
- **Codex:** Queries `codex app-server --listen stdio://` for `account/rateLimits/read`. [Codex App Server reference](https://github.com/openai/codex/blob/main/codex-rs/app-server/README.md)
- **Google Antigravity:** Runs `agy usage --json` and sorts buckets by expiration and lowest remaining quota (so **First active window** also selects the lowest unexpired Antigravity window). Multiple model groups get separate top-bar slots in Gemini-first order. [Antigravity usage docs](https://antigravity.google/docs/cli/commands/usage/)
- **GitHub Copilot:** Runs `gh api --hostname github.com /copilot_internal/user` (undocumented GitHub endpoint).
- **Cursor:** Posts to `https://api.cursor.com/teams/spend` with HTTP Basic Auth and matches the configured team member email case-insensitively. [Cursor Admin API docs](https://cursor.com/docs/account/teams/admin-api)
- **OpenRouter:** Requests `https://openrouter.ai/api/v1/key` with the saved API key. [OpenRouter key endpoint](https://openrouter.ai/docs/api/api-reference/api-keys/get-current-api-key)

For CLI providers, `collector.py` appends `~/.local/bin`, `~/.cargo/bin`, `~/.local/share/pnpm`, and `/home/linuxbrew/.linuxbrew/bin` to `PATH` so CLIs installed there are found from a GNOME Shell session.

### Refresh, states, and credential handling

- **Polling & lock handling:** Between usage polls, CLI/session providers run lightweight `--auth-only` checks every 60 seconds so sign-in changes appear promptly. Locking or blanking the screen pauses polling and terminates active collector processes (`SIGTERM`). Display ages, countdowns, and window expiry update every 15 seconds, and dropdown cooldown text ticks every second while open.
- **Errors, backoffs & expiry:** Provider rate limits apply to both automatic and manual refreshes (for example, at least 15 minutes on Claude HTTP 429 and at least 5 minutes on Cursor/OpenRouter HTTP 429, honoring larger `Retry-After` headers). After a failed refresh, cached readings remain visible, errors appear in the dropdown, and stale values get a `~` marker once older than two refresh intervals. Expired windows are excluded from top-bar selection; split rings keep an expired or once-missing half in place as a centered dash before falling back to a single ring on a second consecutive partial report.
- **Credentials:** Cursor and OpenRouter keys are stored in the desktop keyring and passed to `collector.py` over `stdin` only for that provider's request. All provider calls are read-only and never send prompts or make purchases.

### Local checks

Run the collector and display-logic test suites from the repository root:

```sh
python3 -m unittest discover -v
gjs -m test_format.js
```

If you edit `schemas/org.gnome.shell.extensions.ai-usage-panel.gschema.xml` in an unpacked copy, recompile it with `glib-compile-schemas schemas`.

## License

Extension code is licensed under [GPL-3.0-or-later](LICENSE). Provider marks belong to their respective owners. The Copilot icon is from [GitHub Primer Octicons](https://primer.style/octicons) and includes its [MIT notice](icons/OCTICONS-LICENSE.txt).
