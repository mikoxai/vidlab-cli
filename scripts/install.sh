#!/usr/bin/env bash
# VidLab API CLI + Agent Skills installer.
#
# Installs:
#   1. The `vidlab` CLI (@vidlab/cli on npm, zero dependencies, Node 18.17+)
#   2. All VidLab agent skills (vidlab, vidlab-realistic-images, vidlab-animation-frames, vidlab-ugc-video)
#      into Claude Code (~/.claude/skills), Codex / Grok Bot (~/.agents/skills), and Cursor (~/.cursor/skills)
#
# Usage:
#   curl -fsSL https://raw.githubusercontent.com/mikoxai/vidlab-cli/main/scripts/install.sh | bash
#
# Options:
#   --claude        Install skills into ~/.claude/skills only
#   --codex         Install skills into ~/.agents/skills only (Codex, Grok Bot, generic agents)
#   --cursor        Install skills into ~/.cursor/skills only
#   --dir <folder>  Install skills into a custom folder (writes <folder>/<skill>/SKILL.md)
#   --skills-only   Skip `npm install -g @vidlab/cli` and only install skills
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
      sed -n '2,23p' "$0" 2>/dev/null || true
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
      echo "Note: Node 18.17+ is required for $CLI_PKG (found $(node -v)). Skipping global CLI install; you can still call the VidLab HTTP API directly via the skills."
    fi
  else
    echo "Note: Node.js / npm not found. Skipping global CLI install; installing the VidLab agent skills so your agent can call https://vidlab.ai/v1 directly."
  fi
fi

# 2. Resolve skills/ directory from local checkout if running locally, else fetch tarball from GitHub
tmp_dir=""
cleanup() { if [ -n "$tmp_dir" ]; then rm -rf "$tmp_dir"; fi; }
trap cleanup EXIT

here="${BASH_SOURCE[0]:-}"
skills_root=""
if [ -n "$here" ] && [ -f "$here" ]; then
  repo_root="$(cd "$(dirname "$here")/.." && pwd)"
  if [ -d "$repo_root/skills" ]; then
    skills_root="$repo_root/skills"
  fi
fi

if [ -z "$skills_root" ]; then
  command -v curl >/dev/null 2>&1 || { echo "curl is required to download skills" >&2; exit 1; }
  tmp_dir="$(mktemp -d)"
  curl -fsSL "https://codeload.github.com/$REPO/tar.gz/$REF" | tar -xz -C "$tmp_dir"
  extracted="$(find "$tmp_dir" -mindepth 1 -maxdepth 1 -type d | head -n 1)"
  skills_root="$extracted/skills"
fi

[ -d "$skills_root" ] || { echo "No skills/ directory found in $skills_root" >&2; exit 1; }

# 3. Install every skill folder into selected targets
targets=()
for c in ${clients[@]+"${clients[@]}"}; do
  case "$c" in
    claude) targets+=("$HOME/.claude/skills") ;;
    codex)  targets+=("$HOME/.agents/skills") ;;
    cursor) targets+=("$HOME/.cursor/skills") ;;
  esac
done
for d in ${dirs[@]+"${dirs[@]}"}; do
  targets+=("$d")
done

for target in "${targets[@]}"; do
  for skill_dir in "$skills_root"/*/; do
    [ -f "$skill_dir/SKILL.md" ] || continue
    skill_name="$(basename "$skill_dir")"
    dest="$target/$skill_name/SKILL.md"
    if [ "$dry" -eq 1 ]; then
      echo "[dry-run] install $skill_name -> $dest"
    else
      mkdir -p "$target/$skill_name"
      cp -R "$skill_dir". "$target/$skill_name/"
      echo "Installed skill $skill_name -> $dest"
    fi
  done
done

echo
echo "Done! Next steps:"
echo "  1. Create an API key at https://vidlab.ai/api-keys"
echo "  2. Run: vidlab login   (or: export VIDLAB_API_KEY=\"vidlab_sk_...\")"
echo "  3. Verify: vidlab balance && vidlab models --search vidlab"
