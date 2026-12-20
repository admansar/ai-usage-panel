#!/bin/sh
# Install the current AI Usage Panel source for the current GNOME user.
set -eu

uuid=ai-usage-panel@admansar.github.com
archive_url=https://codeload.github.com/admansar/ai-usage-panel/tar.gz/refs/heads/main

die() {
    printf 'AI Usage Panel: %s\n' "$*" >&2
    exit 1
}

[ "$(id -u)" != 0 ] || die "Run as your desktop user, without sudo."
for cmd in curl python3 gnome-shell gnome-extensions glib-compile-schemas; do
    command -v "$cmd" >/dev/null 2>&1 || die "Missing dependency: $cmd."
done
python3 -c 'import sys; sys.exit(sys.version_info < (3, 10))' ||
    die "Python 3.10 or later is required."
version=$(LC_ALL=C gnome-shell --version) || die "Could not read the GNOME Shell version."
case "$version" in
    "GNOME Shell 46"|"GNOME Shell 46."*|"GNOME Shell 47"|"GNOME Shell 47."*|\
    "GNOME Shell 48"|"GNOME Shell 48."*|"GNOME Shell 49"|"GNOME Shell 49."*|\
    "GNOME Shell 50"|"GNOME Shell 50."*|"GNOME Shell 51"|"GNOME Shell 51."*) ;;
    *) die "Requires GNOME Shell 46–51; found $version." ;;
esac

work=$(mktemp -d) || die "Could not make a temporary directory."
trap 'rm -rf -- "$work"' EXIT
trap 'exit 129' HUP
trap 'exit 130' INT
trap 'exit 143' TERM
cd "$work"
printf '%s\n' 'Downloading AI Usage Panel…'
curl -q --fail --silent --show-error --location --proto '=https' --proto-redir '=https' \
    --connect-timeout 15 --max-time 120 --output source.tar.gz "$archive_url"

# Read only the expected regular files. Never unpack archive paths or symlinks.
python3 - <<'PY'
from pathlib import Path
from shutil import copyfileobj
from tarfile import open as open_tar

files = (
    "metadata.json", "extension.js", "prefs.js", "stylesheet.css", "collector.py",
    "providers.js", "secrets.js", "format.js", "LICENSE",
    "schemas/org.gnome.shell.extensions.ai-usage-panel.gschema.xml",
    "icons/OCTICONS-LICENSE.txt", "icons/agy.svg", "icons/claude.svg",
    "icons/codex.svg", "icons/copilot.svg", "icons/cursor.svg", "icons/openrouter.svg",
)
with open_tar("source.tar.gz", "r:gz") as archive:
    for name in files:
        member = archive.getmember(f"ai-usage-panel-main/{name}")
        if not member.isfile():
            raise ValueError(f"Expected a regular file: {name}")
        target = Path("extension") / name
        target.parent.mkdir(parents=True, exist_ok=True)
        with archive.extractfile(member) as source, target.open("xb") as output:
            copyfileobj(source, output)
PY

gnome-extensions pack --extra-source=collector.py --extra-source=providers.js \
    --extra-source=secrets.js --extra-source=format.js --extra-source=icons \
    --extra-source=LICENSE --out-dir="$work" extension
gnome-extensions install --force "$work/$uuid.shell-extension.zip"

if gnome-extensions enable "$uuid" 2>/dev/null &&
   LC_ALL=C gnome-extensions list --active | grep -Fxq "$uuid"; then
    printf '%s\n' 'AI Usage Panel installed and active.'
elif command -v gjs >/dev/null 2>&1 && gjs -c '
    const Gio = imports.gi.Gio;
    const uuid = "ai-usage-panel@admansar.github.com";
    const settings = new Gio.Settings({schema_id: "org.gnome.shell"});
    if (settings.get_boolean("disable-user-extensions"))
        throw new Error("User extensions are globally disabled.");
    const enabled = settings.get_strv("enabled-extensions");
    const disabled = settings.get_strv("disabled-extensions");
    if (!enabled.includes(uuid) &&
        !settings.set_strv("enabled-extensions", [...enabled, uuid]))
        throw new Error("Could not set the enabled-extensions preference.");
    if (disabled.includes(uuid) &&
        !settings.set_strv("disabled-extensions", disabled.filter(item => item !== uuid)))
        throw new Error("Could not set the disabled-extensions preference.");
    Gio.Settings.sync();
' 2>/dev/null; then
    printf '%s\n' 'AI Usage Panel installed and set to enable. Sign out of GNOME and back in to load it.'
else
    printf 'AI Usage Panel is installed but not active yet. Check that user extensions are enabled, sign out and back in, then run:\n  gnome-extensions enable %s\n' "$uuid"
fi
