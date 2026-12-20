# AI Usage Panel

AI Usage Panel is a GNOME Shell extension that shows your AI quotas and spending in the top bar. Open the menu to see what each provider reports, when a quota resets, and how recently it was checked.

[The problem](#the-problem) · [Before you install](#before-you-install) · [Install](#install) · [Using it](#using-it) · [The overview](#the-overview) · [Preferences](#preferences) · [How it works](#how-it-works)

## The problem

When you switch between AI tools, checking whether you have enough quota for the next task means opening several dashboards or running several CLI commands. One provider may have a five-hour limit and a weekly limit, while another tracks a monthly budget. A single percentage gives you little context unless you know which limit it represents and when it resets.

AI Usage Panel puts the most relevant figure for each provider in the GNOME top bar. The dropdown keeps the other usage windows and reset details one click away.

## Before you install

Use **GNOME Shell 46 through 51** and **Python 3.10 or later**. Check the versions from a terminal in your GNOME session.

```sh
gnome-shell --version
python3 --version
gnome-extensions version
```

Set up the accounts you want to monitor. You only need the tools for your chosen providers. Claude, Codex, and Google Antigravity are enabled on a fresh install. GitHub Copilot, Cursor, and OpenRouter can be enabled under **Preferences → Providers**.

| Provider | Account setup | What the panel can show |
| --- | --- | --- |
| **Claude Code** | Install Claude Code on Linux and sign in with the account you want to monitor. | Five-hour and weekly usage windows when Anthropic reports them. [Claude Code setup](https://code.claude.com/docs/en/setup) |
| **Codex** | Install the `codex` CLI and run `codex login` with your ChatGPT account. Check the session with `codex login status`. | Account rate limits. Window labels follow the durations Codex reports. [Codex App Server reference](https://github.com/openai/codex/blob/main/codex-rs/app-server/README.md) |
| **Google Antigravity** | Install Antigravity CLI **1.5.22 or later** and run `agy login` with your Google account. Try `agy usage --json` to confirm that quota data is available. | Remaining quota and reset times for the model groups returned by the CLI. [Antigravity quota documentation](https://antigravity.google/docs/cli/commands/usage/) |
| **GitHub Copilot** | Install the GitHub CLI and run `gh auth login --hostname github.com` with the account that has Copilot access. | Available Copilot quota categories, which vary by account. [GitHub CLI sign-in](https://cli.github.com/manual/gh_auth_login) |
| **Cursor team spending** | Get a team admin API key from the Cursor dashboard and have the team member's email address ready. Add both under **Preferences → Credentials** after installation. | Remaining on-demand budget when a member has a spending cap, or the amount spent in the current cycle. [Cursor team key setup](https://cursor.com/fedramp/secure-configuration-guide#scg-id-11) |
| **OpenRouter** | Create or choose an OpenRouter API key and add it under **Preferences → Credentials** after installation. | The effective spending budget, the key's spending cap, or monthly spending for the key, in that order. [OpenRouter API key setup](https://openrouter.ai/docs/api_reference/authentication) |

For **Cursor** or **OpenRouter**, you also need a desktop keyring and the libsecret GObject bindings. On Ubuntu, install the bindings with `sudo apt install gir1.2-secret-1`. [Ubuntu libsecret packages](https://packages.ubuntu.com/source/resolute/libsecret)

## Install

### Install a release

1. Download `ai-usage-panel@admansar.github.com.shell-extension.zip` from the **Assets** area of the release. [GitHub Releases](https://github.com/admansar/ai-usage-panel/releases/latest)
2. Open a terminal in the download directory and install the ZIP.

   ```sh
   gnome-extensions install ai-usage-panel@admansar.github.com.shell-extension.zip
   ```

3. Enable **AI Usage Panel** in the GNOME Extensions app, or run the following command. If GNOME cannot find the extension yet, sign out of GNOME, sign back in, and run it again.

   ```sh
   gnome-extensions enable ai-usage-panel@admansar.github.com
   ```

4. Open Preferences from the Extensions app or with the command below. The panel also has a **Preferences** action once its indicator appears.

   ```sh
   gnome-extensions prefs ai-usage-panel@admansar.github.com
   ```

To replace an installed version, use `gnome-extensions install --force` with the new ZIP, then sign out and back in to load it. [GNOME extensions command reference](https://wiki.gnome.org/Projects/GnomeShell/Extensions)

### Build from source

The screenshots and settings reference below describe this source tree. An older release may show fewer controls. To build the version documented here, run this command from the repository directory, then install the resulting ZIP using the steps above.

```sh
gnome-extensions pack --extra-source=collector.py --extra-source=providers.js \
  --extra-source=secrets.js --extra-source=format.js --extra-source=icons \
  --extra-source=README.md --extra-source=screenshots --extra-source=LICENSE .
```

## Using it

1. Open **Preferences → Providers** and enable the services you want to see. For Cursor or OpenRouter, enter the required details on **Credentials** and apply each entry.
2. Give the first automatic check a moment to finish. Click the meters in GNOME's top bar, on the left by default, to open the dropdown.
3. Read the quota line for the window you care about. The dropdown shows the remaining percentage or reported spending, along with the reset time and countdown when the provider supplies them.
4. Use the refresh button in the dropdown header to request a new reading. If a check is running or the action is cooling down, the header shows when it will be available. With **Automatic refresh** off, use this button for each new reading.

If the top bar is empty, open Preferences from the Extensions app and check that at least one provider is enabled and signed in. Enable **Top Bar → Keep a top-bar indicator when empty** to keep the menu accessible. **Dropdown → List signed-out providers in dropdown** can help surface missing sign-ins and missing command-line tools. For Cursor, verify the saved admin key and team member email. For Claude Code, reopen the CLI to renew an expired sign-in.

## The overview

### Top bar

![GNOME top bar showing Claude at 18% for its five-hour window, Codex at 61% for its weekly window, and Antigravity at 42% for its Gemini Pro five-hour window](screenshots/top-bar.png)

*Example quotas shown in GNOME Shell 50 (predates the v4 visual refresh).*

By default, each meter shows the active window with the lowest remaining percentage (or one slot per model group for Google Antigravity, such as `Gem` and `C+G`). If a provider reports only spending or unlimited quotas, the meter uses its first active window. In the example, Claude's five-hour window is at 18% and Codex's weekly window is at 61%. Click the meters to see what each provider reports for its other windows.

With the **5-hour and weekly** view and rings on, a provider that reports both windows shows one split ring around a single logo. The upper half is always the five-hour window and the lower half is always the weekly window, whatever order the provider reports them in. Each half fills clockwise, the upper one from 9 o'clock and the lower one from 3 o'clock, and small gaps at 3 and 9 o'clock keep the halves apart. The values follow on one line, five-hour first, such as `12% 5h · 78% wk`, and each value carries its own warning color.

| What you see | What it means |
| --- | --- |
| `5h`, `wk`, `mo` | Five-hour, weekly, and monthly windows. Antigravity can also show the model group. |
| Orange, red, or `!` | Orange value and ring: at or below the low threshold (default 20%). Red: 0% left. On a split ring, a low half also draws a thicker arc. With percentages hidden, a `!` marks low quotas. |
| `~` | The last reading is older than two refresh intervals and a refresh has failed. |
| Grayscale logo | Every displayed window that reports a percentage has 0% remaining, with exhausted-logo styling enabled. Unlimited windows and windows waiting for a new reading do not count. |
| `Unlimited` or a dashed ring | The provider reports an unlimited quota. |
| Short sliver at the start of a split half | A small positive quota. Any value above 0% draws at least a short sliver, so it never looks exhausted. The value, warnings, and ranking keep the real percentage. |
| Two short marks at the ends of an empty split half | 0% left. The marks are red when top-bar low-quota marks are on, and gray otherwise. |
| One short dash in the middle of a split half | That window passed its reset or was missing from the latest report. Its value shows `—` until a fresh reading arrives. |
| Four dashes in a split half | An unlimited quota, with dashed unlimited rings enabled. Otherwise the half is solid. |
| `$3.00 spent` | Example of a spending-only figure. When a provider reports a budget cap and the amount available, the meter can show a remaining percentage. |
| `—` | A quota value is unavailable for the selected view. |
| `+N` | The compact top-bar layout moved that many providers into the dropdown. |
| `⋯` | An empty indicator that still opens the menu. |

### Dropdown

![Expanded usage menu with Claude, Codex, and Google Antigravity quota windows, reset times and countdowns, plus Refresh usage and Preferences](screenshots/dropdown.png)

*Example dropdown with separate five-hour and weekly windows (predates the v4 visual refresh).*

Each provider has its own card with a progress bar per window, and the header has quick buttons for **Refresh usage** and **Preferences**. Look for **Updated** next to the provider name to check the age of the data, orange or red values to spot windows at or below the threshold, and the reset line to see when a window renews. Reset times follow your local time and locale. A reset reported as a calendar date appears without a countdown. When a cached window has passed its reset time, the dropdown says **Waiting for updated quota** until a fresh value arrives.

The top bar and dropdown have independent window filters, so you can keep the top bar focused on one window and leave the rest visible in the menu. Signed-out providers stay out of the top bar. The dropdown can list them when you enable that option.

## Preferences

![AI Usage Panel Preferences showing provider switches, reorder buttons, the default quota view, and all five settings pages](screenshots/preferences.png)

*Example preferences window (predates the v4 visual refresh).*

Use the search button to find a specific setting. The five pages below cover which providers appear, how their figures are displayed, and when they refresh.

### Providers

- Enable the providers you want. The initial order is **Claude → Codex → Google Antigravity → GitHub Copilot → Cursor → OpenRouter**.
- Use a provider's up and down buttons to reorder it. The order applies to the top bar and dropdown and breaks ties when the top bar ranks providers.
- Expand an enabled provider to override **Default quota view**. The shared default can be changed from **Providers**. Each override still follows the top bar's window filters and fallback.

### Top Bar

| Group | Settings and defaults |
| --- | --- |
| **Layout** | Position defaults to **Left** and can be set to **Center** or **Right**. Names are hidden by default. Turn on **Hide top-bar names when crowded** to hide names once four or more meters are displayed. A name stays visible if it is the meter's only visible element. |
| **Crowded layout** | **Show only the lowest providers in top bar** is off by default. When enabled, it keeps the lowest **2** by default, configurable from **1 to 5**, and shows a `+N` count for the rest. Ranking uses each provider's lowest displayed percentage. Providers with no numerical percentage come after ranked providers. Ties follow the provider order. |
| **Empty indicator** | **Keep a top-bar indicator when empty** is off by default. The indicator still appears when signed-in meters have nothing to draw, or when automatic refresh is off and at least one provider is enabled. If every provider is disabled, the switch controls whether the indicator appears. |
| **Windows** | Set **Default quota view** on **Providers** (defaults to **Lowest remaining**). Other choices are **First active window**, **5-hour window**, **Weekly window**, and **5-hour and weekly**. Each time-specific view selects the lowest matching window. When both are shown, five-hour comes before weekly. With rings on, **5-hour and weekly** switches to a split ring automatically when the provider reports a five-hour and a weekly window. Other durations, such as some Codex windows, and a filtered-out five-hour or weekly window keep the standard layout. |
| **Window filters and fallback** | Five-hour, weekly, and other windows are all visible by default. **Other** includes monthly windows, Copilot categories, and spending budgets. When a specific view finds none of its requested windows, the fallback defaults to **Lowest remaining**. You can choose **First active window** or **Show —**. The fallback uses only windows allowed by the filters. |
| **Meter** | Logos, rings, percentages, and spending are on by default. Ring size starts at **22 px** and supports **16–28 logical px**. Logo size starts at **14 px** and supports **8–28 logical px**. With rings enabled, the logo shrinks as needed to fit. A split ring caps the logo at 8 px less than the ring, such as 14 px in a 22 px ring, so it clears the thicker warning arcs. Each half of a split ring and its value carry their own low or exhausted warning. **Compact spending** is off by default and removes the ring from spending-only meters when enabled. Grayscale exhausted logos and dashed unlimited rings are enabled by default. |
| **Labels** | Window tags are on by default, and the Antigravity model group is off by default. The `5h`, `wk`, and `mo` tags can be switched individually. The master window-tag switch also controls whether the model group can appear. Screen readers announce the selected windows by name regardless of tag settings. |
| **Warnings** | Low-quota and stale-data markers are on by default. The low threshold starts at **20%** and is shared with the dropdown. Each surface has its own warning switch. Top-bar warning markers can stay visible with percentages hidden. |

On a narrow display, try hiding names when crowded or showing only the lowest providers. To watch two windows for a single provider, expand its row on **Providers** and choose **5-hour and weekly**.

### Dropdown

| Group | Settings and defaults |
| --- | --- |
| **Windows** | Five-hour, weekly, and other windows are enabled by default and can be filtered independently of the top bar. |
| **Quota details** | Window names, percentages, spending, the `left` suffix, and a progress bar per window are on by default. With window names hidden, five-hour rows come first, followed by weekly and other rows. |
| **Reset and refresh details** | Reset countdowns, reset dates and times, data age, refresh errors, and manual refresh cooldown text are on by default. A countdown needs a reported reset time. |
| **Signed-out providers** | Off by default. Turn this on to list signed-out providers and providers whose CLI is missing. |
| **Warnings** | Enabled by default. A low quota turns orange, and red at 0%. This switch is independent of the top-bar warning and uses the same threshold. |

### Refresh

| Setting | Default | Behavior |
| --- | --- | --- |
| **Automatic refresh** | On | Checks enabled providers while the screen is active and unlocked. Turn it off to request readings with **Refresh usage**. |
| **Refresh interval (seconds)** | 180 | Time between automatic quota checks, configurable from **30 to 86,400 seconds**. |
| **Manual refresh cooldown (seconds)** | 10 | Minimum time between manual checks for a provider, configurable from **0 to 86,400 seconds**. Set it to **0** to remove this local cooldown. Provider-requested delays still apply. |

Updates carry over an existing custom refresh interval and use your previous warning preference to initialize the dropdown warning if it has never been set.

### Credentials

- **Cursor** requires a team admin API key and the email of the member whose spending you want to track. Apply the email and key separately.
- **OpenRouter** requires the API key whose spending or limit you want to monitor. Apply the key to save it in your desktop keyring.
- To replace a key, enter and apply a new one. To delete a stored key, use **Remove** for that provider.

## How it works

The GNOME Shell extension starts a local Python collector for each enabled provider when a check is due. The collector reads quota or spending data using the provider's CLI or API and returns a report with window names, values, and reset information. The extension keeps the latest reports in memory and formats them for the top bar and dropdown. Display settings and the Cursor member email are stored in GSettings.

### Provider integrations

- **Claude Code** reads the local Claude Code session and sends its token to `api.anthropic.com` for OAuth usage. The usage endpoint is undocumented.
- **Codex** asks the local CLI app server for `account/rateLimits/read` over standard input and output. [Codex App Server reference](https://github.com/openai/codex/blob/main/codex-rs/app-server/README.md)
- **Google Antigravity** reads `agy usage --json`. The collector orders active windows by lowest remaining quota, so **First active window** also selects the lowest Antigravity window. When it reports more than one model group, each group keeps its own labeled slot, and **5-hour and weekly** with rings on gives each group its own split ring (with the logo on the first ring). [Antigravity quota documentation](https://antigravity.google/docs/cli/commands/usage/)
- **GitHub Copilot** uses the authenticated GitHub CLI to read the account's quota from an undocumented GitHub endpoint. Availability and returned categories can vary by account.
- **Cursor** reads the team's on-demand spending and selects the configured member by email. [Team spending endpoint](https://docs.grok.com/build/agents-window/account/teams/admin-api#get-spending-data)
- **OpenRouter** reads metadata and spending for the configured API key. [OpenRouter key endpoint](https://openrouter.ai/docs/api/api-reference/api-keys/get-current-api-key)

### Refresh and credential handling

Automatic checks pause when the screen is locked or blanked. Provider-requested cooldowns apply to automatic and manual checks. If a refresh fails, the panel can keep the last successful reading, mark it as stale after two refresh intervals, and show the error in the dropdown. Windows with a past reset time are omitted from the top-bar selection until the provider returns updated values. A split ring keeps that half in place as a waiting mark, so its layout does not change. If one successful report leaves out a window of the pair, the split ring keeps that half too. A second report in a row without it switches the meter to a single ring.

Cursor and OpenRouter keys are stored in the desktop keyring. The extension passes each key to the local collector over standard input for its provider's request. Provider calls read usage data without sending prompts or making purchases.

### Local checks

Run the collector and display-logic tests from the repository directory. If you edit the settings schema, compile it with `glib-compile-schemas schemas`.

```sh
python3 -m unittest discover -v
gjs -m test_format.js
```

The extension code is licensed under [GPL-3.0-or-later](LICENSE). Provider marks belong to their respective owners. The Copilot icon comes from [GitHub Primer Octicons](https://primer.style/octicons) and includes its [MIT notice](icons/OCTICONS-LICENSE.txt).
