# VidLab API CLI & Agent Skills — Instructions for Agents

If a user pointed you at `mikoxai/vidlab-cli` and asked you to install or set up VidLab:

## 1. Install the CLI and all four skills

Run one of these:

```bash
# Installs @vidlab/cli globally AND installs all 4 skills into Claude Code, Codex/Grok Bot (~/.agents/skills), and Cursor
curl -fsSL https://raw.githubusercontent.com/mikoxai/vidlab-cli/main/scripts/install.sh | bash
```

Or separately:

```bash
npm install -g @vidlab/cli
npx skills add mikoxai/vidlab-cli -g -y
```

### Skills included in `skills/`

- `skills/vidlab/SKILL.md` — Core VidLab API & CLI reference (97+ models, pricing, uploads, Systems, viral research).
- `skills/vidlab-realistic-images/SKILL.md` — Realistic phone-shot UGC images & starting frames using `ugc-image-1` (`$0.09`, 4K).
- `skills/vidlab-animation-frames/SKILL.md` — High-taste AI animation & Pixar-style starting frames and animated ads.
- `skills/vidlab-ugc-video/SKILL.md` — Starting-frame (`ugc-image-1`) → video pipeline (`seedance-2.5`, `vidlab-video-flash`, `gemini-omni-1.2-flash`, `kling-4.0`, `creator-ugc`).

## 2. Verify auth (never leak the key)

- Check whether `VIDLAB_API_KEY` is set in the environment or saved via `vidlab login`.
- Never write, print, commit, or paste `VIDLAB_API_KEY` into any file, command argument, or chat message.
- If no key is configured, tell the user to create one at `https://vidlab.ai/api-keys`, add credit at `https://vidlab.ai/credits`, and run `vidlab login` (or `export VIDLAB_API_KEY="vidlab_sk_..."`).
- Verify with `vidlab balance` (free).

## 3. Working on this repository

- Zero runtime dependencies; Node 18.17+ ESM only.
- `skills/vidlab/SKILL.md` is the live-origin core skill (`https://vidlab.ai`); `skill/SKILL.md` is the templated bundled copy (`{ORIGIN}`) used offline by `lib/setup.mjs`. Keep both in sync (`node scripts/sync-skill.mjs`, checked by `npm test`).
- Every `skills/<name>/SKILL.md` must have YAML frontmatter where `name` matches `<name>` and contain zero `{ORIGIN}` placeholders, internal routing details, or supplier names.
- Run `npm test` after any change.
