# AI Usage Panel

A GNOME Shell extension that puts AI usage in one top-bar menu. See remaining quota, reported spending, and reset times. Exhausted quotas have grayscale logos. Signed-out providers disappear.

## Install

Use GNOME Shell 50 and Python 3.10 or later. Download the ZIP from [GitHub Releases](https://github.com/admansar/ai-usage-panel/releases/latest).

1. Run `gnome-extensions install ai-usage-panel@admansar.github.com.shell-extension.zip`.
2. Sign out and back in if GNOME has yet to discover the extension.
3. Enable **AI Usage Panel** in the Extensions app, or run `gnome-extensions enable ai-usage-panel@admansar.github.com`.

Open the extension’s preferences to pick providers, change the top-bar position, show or hide provider names, and set the refresh interval.

## Providers

- **Claude Code** uses the Linux Claude Code sign-in and sends the session token only to `api.anthropic.com`. The quota endpoint is undocumented. Open Claude Code to renew an expired login.
- **Codex** uses the installed `codex` CLI and its [account rate-limits request](https://github.com/openai/codex/blob/main/codex-rs/app-server/README.md). Sign in with the ChatGPT account whose quota you want to track.
- **Google Antigravity** uses [`agy usage --json`](https://antigravity.google/docs/cli/commands/usage/) with Antigravity CLI 1.5.22 or newer. The meter shows the lowest remaining quota when several windows are reported.
- **GitHub Copilot** uses the existing `gh auth login` and the signed-in user's GitHub Copilot quota. This integration uses an undocumented GitHub endpoint, so availability can vary by account.
- **Cursor team spending** uses [Cursor's Admin API](https://cursor.com/docs/account/teams/admin-api). In Preferences, save a team admin key and enter the exact team member email. The meter shows on-demand budget remaining when a per-user cap is available, or reports on-demand spending.
- **OpenRouter** uses the [current API key endpoint](https://openrouter.ai/docs/api/api-reference/api-keys/get-current-api-key). Save an OpenRouter key in Preferences. The meter shows its effective spending budget or key cap if one is reported, or monthly key spending.

Copilot, Cursor, and OpenRouter are optional and disabled initially. Cursor and OpenRouter use the desktop keyring through libsecret's GObject bindings (`gir1.2-secret-1` on Ubuntu). Each saved key is sent only to its provider. The extension keeps usage results in memory and stores display preferences in GSettings. Provider calls read usage data and do not send prompts or make purchases.

## Build

From this directory, run:

```sh
gnome-extensions pack --extra-source=collector.py --extra-source=providers.js \
  --extra-source=secrets.js --extra-source=icons --extra-source=README.md \
  --extra-source=LICENSE .
```

Run the quota parser tests with `python3 -m unittest discover -v`.

## License

Extension code is licensed under [GPL-3.0-or-later](LICENSE). Provider marks identify the services and belong to their respective owners. The Copilot icon is from [GitHub Primer Octicons](https://primer.style/octicons), with its [MIT notice](icons/OCTICONS-LICENSE.txt) included.
