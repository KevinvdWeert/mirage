#!/usr/bin/env bash
# Install the Mirage desktop app for the current user: Electron, an entry in the
# application menu and the icon. Run again after moving the repository.
set -euo pipefail

REPO_ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
APP_DIR="$REPO_ROOT/desktop"
DATA_HOME="${XDG_DATA_HOME:-$HOME/.local/share}"

for tool in node npm docker; do
  command -v "$tool" >/dev/null || { echo "$tool is required" >&2; exit 1; }
done

# For the workspace and remote control; the lock file may name new packages.
(cd "$REPO_ROOT" && npm ci --no-audit --no-fund)
(cd "$APP_DIR" && npm ci --no-audit --no-fund && node node_modules/electron/install.js)

# By full path in the menu entry: some icon themes ship an unrelated "mirage"
# icon, which would win from ours by name.
icon="$DATA_HOME/mirage/icon.png"
install -Dm644 "$APP_DIR/src/icon.png" "$icon"
# The menu does not read shell profiles, so pass on where node and the
# launcher were found.
app_path="$(dirname "$(command -v node)"):$HOME/.local/bin:/usr/local/bin:/usr/bin:/bin"
install -d "$DATA_HOME/applications"
cat > "$DATA_HOME/applications/io.github.kevinvdweert.mirage.desktop" <<ENTRY
[Desktop Entry]
Type=Application
Name=Mirage
Comment=Agent workspace
Exec=env "PATH=$app_path" "$APP_DIR/node_modules/electron/dist/electron" "$APP_DIR"
Icon=$icon
Terminal=false
Categories=Development;Security;
StartupWMClass=io.github.kevinvdweert.mirage
ENTRY
if command -v update-desktop-database >/dev/null; then update-desktop-database -q "$DATA_HOME/applications"; fi
echo "Installed Mirage. Open it from the application menu or with: mirage"
