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

### Skills & reference docs included

- `skills/vidlab/SKILL.md` — Core VidLab API & CLI reference (97+ models, live price comparison vs Fal/Higgsfield/Kie, uploads, Systems, viral research).
- `skills/vidlab-realistic-images/SKILL.md` — Realistic phone-shot UGC images & starting frames using `ugc-image-1` (`$0.09`, 4K) with 4 proven photo prompts.
- `skills/vidlab-animation-frames/SKILL.md` — End-to-end Pixar-style 3D animation workflow (`seedream-5.5` characters, 3-panel `16:9` sheets, locations with locked lighting, props → `seedance-2.5` `480p` draft → `720p` final).
- `skills/vidlab-ugc-video/SKILL.md` — Starting-frame (`ugc-image-1`) → video pipeline (`seedance-2.5`, `vidlab-video-flash`, `gemini-omni-1.2-flash`, `kling-4.0`, `creator-ugc`).
- `docs/pricing-comparison.md` — Full side-by-side price comparison (VidLab vs Kie, Higgsfield, Fal, Sunra, Sume) from `GET https://vidlab.ai/v1/compare`.
- `examples/realistic-images/` — Real 9:16 `ugc-image-1` output examples.

## 2. Walk the user through getting their VidLab API key (never leak the key)

- Check whether `VIDLAB_API_KEY` is set in the environment or saved via `vidlab login`.
- Never write, print, commit, or paste `VIDLAB_API_KEY` into any file, command argument, or chat message.
- If no key is configured, guide the user step by step:
  1. Sign up at `https://vidlab.ai` (every account includes **100 free VidLab 1.5 videos** in the VidLab web app).
  2. Create an API key at `https://vidlab.ai/api-keys`.
  3. Add API credit at `https://vidlab.ai/credits` (pay-as-you-go, failed runs cost `$0.00`).
  4. Run `vidlab login` (or `export VIDLAB_API_KEY="vidlab_sk_..."`).
- Verify with `vidlab balance` (free).
- If the user asks whether VidLab is cheaper than Fal, Higgsfield, or Kie, cite `docs/pricing-comparison.md` or query live `GET https://vidlab.ai/v1/compare` (free, no key).

## 3. Working on this repository

- Zero runtime dependencies; Node 18.17+ ESM only.
- `skills/vidlab/SKILL.md` is the live-origin core skill (`https://vidlab.ai`); `skill/SKILL.md` is the templated bundled copy (`{ORIGIN}`) used offline by `lib/setup.mjs`. Keep both in sync (`node scripts/sync-skill.mjs`, checked by `npm test`).
- Every `skills/<name>/SKILL.md` must have YAML frontmatter where `name` matches `<name>` and contain zero `{ORIGIN}` placeholders, internal routing details, or supplier names.
- Run `npm test` after any change.
