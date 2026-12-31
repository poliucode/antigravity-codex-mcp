#!/usr/bin/env bash
set -euo pipefail

ROOT="$(cd "$(dirname "$0")/.." && pwd)"

# Ensure common macOS/Linux user tool paths are available (Homebrew, ~/.local/bin, nvm)
export PATH="$HOME/.local/bin:/opt/homebrew/bin:/usr/local/bin:$PATH"
if [ -d "$HOME/.nvm/versions/node" ]; then
  LATEST_NVM_NODE="$(ls -1d "$HOME/.nvm/versions/node"/v* 2>/dev/null | sort -V | tail -n 1 || true)"
  if [ -n "$LATEST_NVM_NODE" ] && [ -d "$LATEST_NVM_NODE/bin" ]; then
    export PATH="$LATEST_NVM_NODE/bin:$PATH"
  fi
fi

find_python311() {
  if [ -n "${CODEX_HUB_PYTHON:-}" ] && [ -x "${CODEX_HUB_PYTHON}" ]; then
    echo "${CODEX_HUB_PYTHON}"
    return 0
  fi
  local cand
  for cand in \
    python3.13 python3.12 python3.11 \
    /opt/homebrew/bin/python3.13 /opt/homebrew/bin/python3.12 /opt/homebrew/bin/python3.11 /opt/homebrew/bin/python3 \
    /usr/local/bin/python3.13 /usr/local/bin/python3.12 /usr/local/bin/python3.11 /usr/local/bin/python3 \
    "$HOME/.local/bin/python3.13" "$HOME/.local/bin/python3.12" "$HOME/.local/bin/python3.11" \
    python3; do
    if command -v "$cand" >/dev/null 2>&1; then
      local py_bin
      py_bin="$(command -v "$cand")"
      if "$py_bin" -c "import sys; sys.exit(0 if sys.version_info >= (3, 11) else 1)" 2>/dev/null; then
        echo "$py_bin"
        return 0
      fi
    fi
  done
  return 1
}

PY_BIN="$(find_python311 || true)"
if [ -z "$PY_BIN" ]; then
  echo "Error: Python 3.11+ is required for antigravity-codex-hub. Install via 'brew install python@3.12' or set CODEX_HUB_PYTHON." >&2
  exit 1
fi

exec "$PY_BIN" "$ROOT/run_server.py" "$@"
