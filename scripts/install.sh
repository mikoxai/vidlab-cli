#!/usr/bin/env bash
# VidLab API CLI + Agent Skill installer.
#
# Installs:
#   1. The `vidlab` CLI (@vidlab/cli on npm, zero dependencies, Node 18.17+)
#   2. The VidLab agent skill (SKILL.md) for Claude Code, Codex / Grok Bot (~/.agents/skills), and Cursor
#
# Usage:
#   curl -fsSL https://raw.githubusercontent.com/mikoxai/vidlab-cli/main/scripts/install.sh | bash
#
# Options:
#   --claude        Install skill into ~/.claude/skills/vidlab only
#   --codex         Install skill into ~/.agents/skills/vidlab only (Codex, Grok Bot, generic agents)
#   --cursor        Install skill into ~/.cursor/skills/vidlab only
#   --dir <folder>  Install skill into a custom folder (writes <folder>/SKILL.md)
#   --skills-only   Skip `npm install -g @vidlab/cli` and only install SKILL.md
#   --dry-run       Show what would be installed without writing anything
#   -h, --help      Show this help
#
# Never reads, prints, or writes API keys. Run `vidlab login` or set `VIDLAB_API_KEY` after install.
set -euo pipefail

REPO="${VIDLAB_CLI_REPO:-mikoxai/vidlab-cli}"
REF="${VIDLAB_CLI_REF:-main}"
CLI_PKG="${VIDLAB_CLI_PKG:-@vidlab/cli}"

clients=()
dirs=()
skills_only=0
dry=0

while [ $# -gt 0 ]; do
  case "$1" in
    --claude) clients+=("claude") ;;
    --codex) clients+=("codex") ;;
    --cursor) clients+=("cursor") ;;
    --dir)
      shift
      [ $# -gt 0 ] || { echo "--dir requires a folder path" >&2; exit 2; }
      dirs+=("$1")
      ;;
    --skills-only) skills_only=1 ;;
    --dry-run) dry=1 ;;
    -h|--help)
      sed -n '2,22p' "$0" 2>/dev/null || true
      exit 0
      ;;
    *)
      echo "Unknown option: $1" >&2
      exit 2
      ;;
  esac
  shift
done

if [ ${#clients[@]} -eq 0 ] && [ ${#dirs[@]} -eq 0 ]; then
  clients=("claude" "codex" "cursor")
fi

# 1. Install @vidlab/cli if Node >= 18.17 and npm are available
if [ "$skills_only" -eq 0 ]; then
  if command -v node >/dev/null 2>&1 && command -v npm >/dev/null 2>&1; then
    if node -e 'const [a,b]=process.versions.node.split(".").map(Number);process.exit(a>18||(a===18&&b>=17)?0:1)' 2>/dev/null; then
      if [ "$dry" -eq 1 ]; then
        echo "[dry-run] npm install -g $CLI_PKG"
      else
        echo "Installing $CLI_PKG..."
        npm install -g "$CLI_PKG"
      fi
    else
      echo "Note: Node 18.17+ is required for $CLI_PKG (found $(node -v)). Skipping global CLI install; you can still call the VidLab HTTP API directly via the skill."
    fi
  else
    echo "Note: Node.js / npm not found. Skipping global CLI install; installing the VidLab agent skill so your agent can call https://vidlab.ai/v1 directly."
  fi
fi

# 2. Resolve SKILL.md from local checkout if running locally, else fetch from GitHub (fallback: vidlab.ai)
skill_tmp=""
cleanup() { if [ -n "$skill_tmp" ]; then rm -f "$skill_tmp"; fi; }
trap cleanup EXIT

here="${BASH_SOURCE[0]:-}"
local_skill=""
if [ -n "$here" ] && [ -f "$here" ]; then
  repo_root="$(cd "$(dirname "$here")/.." && pwd)"
  if [ -f "$repo_root/skills/vidlab/SKILL.md" ]; then
    local_skill="$repo_root/skills/vidlab/SKILL.md"
  fi
fi

if [ -n "$local_skill" ]; then
  skill_src="$local_skill"
else
  command -v curl >/dev/null 2>&1 || { echo "curl is required to download SKILL.md" >&2; exit 1; }
  skill_tmp="$(mktemp)"
  if ! curl -fsSL "https://raw.githubusercontent.com/$REPO/$REF/skills/vidlab/SKILL.md" -o "$skill_tmp"; then
    curl -fsSL "https://vidlab.ai/SKILL.md" -o "$skill_tmp"
  fi
  skill_src="$skill_tmp"
fi

# 3. Install SKILL.md into selected targets
targets=()
for c in ${clients[@]+"${clients[@]}"}; do
  case "$c" in
    claude) targets+=("$HOME/.claude/skills/vidlab") ;;
    codex)  targets+=("$HOME/.agents/skills/vidlab") ;;
    cursor) targets+=("$HOME/.cursor/skills/vidlab") ;;
  esac
done
for d in ${dirs[@]+"${dirs[@]}"}; do
  targets+=("$d")
done

for target in "${targets[@]}"; do
  dest="$target/SKILL.md"
  if [ "$dry" -eq 1 ]; then
    echo "[dry-run] install SKILL.md -> $dest"
  else
    mkdir -p "$target"
    cp "$skill_src" "$dest"
    echo "Installed VidLab skill -> $dest"
  fi
done

echo
echo "Done! Next steps:"
echo "  1. Create an API key at https://vidlab.ai/api-keys"
echo "  2. Run: vidlab login   (or: export VIDLAB_API_KEY=\"vidlab_sk_...\")"
echo "  3. Verify: vidlab balance && vidlab models --kind video --search seedance"
