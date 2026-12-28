#!/usr/bin/env bash
# Run the web dashboard natively on Linux against the running Decepticon stack.
#
# The backend (LangGraph, LiteLLM, Neo4j, PostgreSQL) stays in Docker as
# installed by the launcher. Only Next.js runs on the host, bound to 127.0.0.1.
#
# Usage: scripts/web-local.sh [--build]
#   --build   Rebuild even when the existing build is up to date.
#
# Overrides: DECEPTICON_HOME, WEB_PORT.
set -euo pipefail

REPO_ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
WEB_DIR="$REPO_ROOT/clients/web"
STANDALONE_DIR="$WEB_DIR/.next/standalone/clients/web"
STATE_HOME="${DECEPTICON_HOME:-$HOME/.decepticon}"
ENV_FILE="$STATE_HOME/.env"
# Written only after every build step succeeded, so a build that stops halfway
# is never mistaken for a usable one.
BUILD_STAMP="$WEB_DIR/.next/web-local.stamp"

log() { printf '[web-local] %s\n' "$*"; }
die() { printf '[web-local] ERROR: %s\n' "$*" >&2; exit 1; }

FORCE_BUILD=0
case "${1:-}" in
  "") ;;
  --build) FORCE_BUILD=1 ;;
  *) die "unknown option: $1 (usage: scripts/web-local.sh [--build])" ;;
esac

# Read one value without sourcing the file: it holds unrelated provider keys
# that the dashboard and its child processes have no use for.
read_env() {
  local value=""
  if [[ -r "$ENV_FILE" ]]; then
    value="$(sed -n "s/^$1=//p" "$ENV_FILE" | tail -n 1)"
    value="${value%$'\r'}"
    if [[ "$value" =~ ^\"(.*)\"$ || "$value" =~ ^\'(.*)\'$ ]]; then
      value="${BASH_REMATCH[1]}"
    fi
  fi
  printf '%s' "${value:-$2}"
}

port_in_use() { (exec 3<>"/dev/tcp/127.0.0.1/$1") 2>/dev/null; }

for tool in node npm docker; do
  command -v "$tool" >/dev/null || die "$tool is required"
done

STACK_NAME="$(read_env DECEPTICON_STACK_NAME "")"
POSTGRES_CONTAINER="decepticon${STACK_NAME:+-$STACK_NAME}-postgres"
POSTGRES_PORT="$(read_env POSTGRES_PORT 5432)"
POSTGRES_PASSWORD="$(read_env POSTGRES_PASSWORD decepticon)"
LANGGRAPH_PORT="$(read_env LANGGRAPH_PORT 2024)"
LITELLM_PORT="$(read_env LITELLM_PORT 4000)"
NEO4J_BOLT_PORT="$(read_env NEO4J_BOLT_PORT 7687)"
NEO4J_HTTP_PORT="$(read_env NEO4J_HTTP_PORT 7474)"
WEB_PORT="${WEB_PORT:-$(read_env WEB_PORT 3000)}"

docker exec "$POSTGRES_CONTAINER" pg_isready -U decepticon -q 2>/dev/null \
  || die "$POSTGRES_CONTAINER is not ready. Start the agents with: mirage backend NAME"
port_in_use "$LANGGRAPH_PORT" \
  || die "LangGraph is not listening on port $LANGGRAPH_PORT. Start the agents with: mirage backend NAME"
if port_in_use "$WEB_PORT"; then
  die "port $WEB_PORT is already in use. Set WEB_PORT to another port"
fi

encoded_password="$(PASSWORD="$POSTGRES_PASSWORD" node -p 'encodeURIComponent(process.env.PASSWORD)')"
export DATABASE_URL="postgresql://decepticon:${encoded_password}@127.0.0.1:${POSTGRES_PORT}/decepticon_web"

if [[ ! -d "$REPO_ROOT/node_modules" ]]; then
  log "Installing npm packages..."
  (cd "$REPO_ROOT" && npm ci --no-audit --no-fund)
fi

needs_build() {
  [[ "$FORCE_BUILD" == 1 || ! -f "$STANDALONE_DIR/server.js" || ! -f "$BUILD_STAMP" ]] && return 0
  [[ -n "$(find "$WEB_DIR/src" "$WEB_DIR/public" "$WEB_DIR/prisma" "$WEB_DIR/package.json" \
    "$WEB_DIR/next.config.ts" "$REPO_ROOT/clients/shared/streaming/src" "$REPO_ROOT/package-lock.json" \
    -path "$WEB_DIR/src/generated" -prune -o -type f -newer "$BUILD_STAMP" -print -quit)" ]]
}

if needs_build; then
  log "Building the dashboard..."
  rm -f "$BUILD_STAMP"
  build_started="$(date +%s)"
  (cd "$REPO_ROOT" && npm run build --workspace=@decepticon/streaming)
  (cd "$WEB_DIR" && npx prisma generate && npm run build)
  # Standalone output leaves static assets out; the server expects them here.
  rm -rf "$STANDALONE_DIR/.next/static" "$STANDALONE_DIR/public"
  cp -R "$WEB_DIR/.next/static" "$STANDALONE_DIR/.next/static"
  cp -R "$WEB_DIR/public" "$STANDALONE_DIR/public"
  # Date it from the start, so edits made during the build trigger a rebuild.
  touch -d "@$build_started" "$BUILD_STAMP"
fi

# PostgreSQL only runs its init scripts on an empty volume, so a stack that was
# first started without the dashboard has no database for it yet.
if [[ "$(docker exec "$POSTGRES_CONTAINER" psql -U decepticon -d postgres -tAc \
  "SELECT 1 FROM pg_database WHERE datname = 'decepticon_web'")" != 1 ]]; then
  log "Creating the decepticon_web database..."
  docker exec "$POSTGRES_CONTAINER" psql -U decepticon -d postgres -qc "CREATE DATABASE decepticon_web"
fi
log "Applying database migrations..."
(cd "$WEB_DIR" && npx prisma migrate deploy)

LITELLM_MASTER_KEY="$(read_env LITELLM_MASTER_KEY sk-decepticon-master)"
NEO4J_PASSWORD="$(read_env NEO4J_PASSWORD decepticon-graph)"
export LITELLM_MASTER_KEY NEO4J_PASSWORD
export NODE_ENV=production
export NEXT_PUBLIC_DECEPTICON_EDITION=oss
export LANGGRAPH_API_URL="http://127.0.0.1:$LANGGRAPH_PORT"
export NEXT_PUBLIC_LANGGRAPH_API_URL="http://localhost:$LANGGRAPH_PORT"
export LITELLM_URL="http://127.0.0.1:$LITELLM_PORT"
export NEO4J_URI="bolt://127.0.0.1:$NEO4J_BOLT_PORT"
export NEO4J_HTTP_URL="http://127.0.0.1:$NEO4J_HTTP_PORT"
export NEO4J_USER=neo4j
# The backend serves one engagement at a time; ask it which before every run.
export DECEPTICON_LANGGRAPH_CONTAINER="decepticon${STACK_NAME:+-$STACK_NAME}-langgraph"
export WORKSPACE_PATH="$STATE_HOME/workspace"
# The CLI container creates its own state as root, so keep dashboard state apart.
export DECEPTICON_WEB_STATE_DIR="${XDG_STATE_HOME:-$HOME/.local/state}/decepticon-web"
unset DECEPTICON_HOME
export PORT="$WEB_PORT" HOSTNAME=127.0.0.1
install -d -m 0700 "$DECEPTICON_WEB_STATE_DIR"

cd "$WEB_DIR"
log "Workspace: http://localhost:$WEB_PORT  (Ctrl+C stops it; the backend keeps running)"
exec node "$STANDALONE_DIR/server.js"
