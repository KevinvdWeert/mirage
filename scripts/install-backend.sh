#!/usr/bin/env bash
# Install the Mirage backend from this repository: build the container images,
# install the launcher and copy the stack files to MIRAGE_HOME. Settings, data
# and engagements that already exist are kept. Install with: make install
set -euo pipefail

REPO_ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
export MIRAGE_HOME="${MIRAGE_HOME:-$HOME/.mirage}"
export MIRAGE_VERSION=local
BIN_DIR="${MIRAGE_BIN_DIR:-$HOME/.local/bin}"

for tool in docker go git; do
  command -v "$tool" >/dev/null || { echo "install-backend: $tool is required" >&2; exit 1; }
done
cd "$REPO_ROOT"

# Mirage keeps the version number of the release it is based on.
VERSION="$(git describe --tags --abbrev=0 --match 'v[0-9]*' 2>/dev/null || echo v0.0.0)"
export VERSION="${VERSION#v}"

profiles=(--profile cli --profile c2-sliver --profile reversing --profile web)
compose() { docker compose --project-directory "$REPO_ROOT" -f docker-compose.yml "${profiles[@]}" "$@"; }

services=(langgraph litellm skillogy cli)
# The app serves the workspace, so the container for /web is only built on request.
[[ "${1:-}" == --all ]] && services+=(web)
# These hold large tools that rarely change, so build them only when missing.
# Run with --all to rebuild them too.
for service in sandbox c2-sliver rea-mcp; do
  image="ghcr.io/kevinvdweert/mirage-${service%-mcp}:$MIRAGE_VERSION"
  if [[ "${1:-}" == --all ]] || ! docker image inspect "$image" >/dev/null 2>&1; then
    services+=("$service")
  fi
done
echo "Building: ${services[*]}"
compose build "${services[@]}"

echo "Installing the launcher..."
mkdir -p "$BIN_DIR"
(cd clients/launcher && CGO_ENABLED=0 go build \
  -ldflags '-X github.com/KevinvdWeert/mirage/clients/launcher/cmd.version=dev' -o "$BIN_DIR/mirage-launcher" .)

install -d -m 0755 "$MIRAGE_HOME" "$MIRAGE_HOME/config" "$MIRAGE_HOME/workspace" "$MIRAGE_HOME/usage"
install -d -m 0700 "$MIRAGE_HOME/approvals" "$MIRAGE_HOME/approvals/requests" "$MIRAGE_HOME/approvals/decisions"
install -m 0644 docker-compose.yml .env.example "$MIRAGE_HOME/"
install -m 0644 config/litellm.yaml "$MIRAGE_HOME/config/"
if [[ -w "$MIRAGE_HOME" ]] && { [[ ! -e "$MIRAGE_HOME/containers" ]] || [[ -w "$MIRAGE_HOME/containers/postgres-init" ]]; }; then
  install -D -m 0755 -t "$MIRAGE_HOME/containers/postgres-init" containers/postgres-init/*
fi
echo "$MIRAGE_VERSION" > "$MIRAGE_HOME/.version"
echo "Installed the Mirage backend $VERSION in $MIRAGE_HOME"
