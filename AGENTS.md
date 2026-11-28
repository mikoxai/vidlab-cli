# VidLab API CLI & Agent Skill — Instructions for Agents

If a user pointed you at `mikoxai/vidlab-cli` and asked you to install or set up VidLab:

## 1. Install the CLI and skill

Run one of these (prefer the one-liner or `npx skills add` + `npm install -g @vidlab/cli`):

```bash
# Installs @vidlab/cli globally AND copies skills/vidlab/SKILL.md into Claude Code, Codex/Grok Bot (~/.agents/skills), and Cursor
curl -fsSL https://raw.githubusercontent.com/mikoxai/vidlab-cli/main/scripts/install.sh | bash
```

Or separately:

```bash
npm install -g @vidlab/cli
npx skills add mikoxai/vidlab-cli -g -y
```

Or without global npm install:

```bash
npx @vidlab/cli setup
```

Read `skills/vidlab/SKILL.md` for full usage instructions once installed.

## 2. Verify auth (never leak the key)

- Check whether `VIDLAB_API_KEY` is set in the environment or saved via `vidlab login`.
- Never write, print, commit, or paste `VIDLAB_API_KEY` into any file, command argument, or chat message.
- If no key is configured, tell the user to create one at `https://vidlab.ai/api-keys`, add credit at `https://vidlab.ai/credits`, and run `vidlab login` (or `export VIDLAB_API_KEY="vidlab_sk_..."`).
- Verify with `vidlab balance` (free).

## 3. Working on this repository

- Zero runtime dependencies; Node 18.17+ ESM only.
- `skills/vidlab/SKILL.md` is the live-origin skill (`https://vidlab.ai`); `skill/SKILL.md` is the templated bundled copy (`{ORIGIN}`) used offline by `lib/setup.mjs`. Keep both in sync (`npm test` checks this).
- Never document internal routing, unshipped endpoints, or supplier names — public VidLab API behaviour only.
- Run `npm test` after any change.
