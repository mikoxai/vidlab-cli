---
name: vidlab-animation-frames
description: Create high-taste AI animation and Pixar-style starting frames and animated ad sequences on VidLab via the vidlab CLI or HTTP API. Use when the user asks for Pixar-style 3D ads, claymation, anime, comic, paper-cutout, or stylized animated starting frames and videos, or wants stronger character design and taste before animating in Seedance, Gemini Omni, or Kling.
---

# High-Taste AI Animation & Pixar-Style Starting Frames

Why some AI animation ads look 10x better than others comes down to the **starting frame**: character silhouette, facial expression, material texture, color palette, and framing locked *before* video generation starts. Stills cost cents (`$0.02–$0.09`), so lock the character and opening shot as stills first, then animate only the approved frames.

## Prerequisites

- **CLI:** `npm install -g @vidlab/cli` (or prefix with `npx @vidlab/cli`).
- **Key:** `VIDLAB_API_KEY` in the environment, or saved via `vidlab login` (`https://vidlab.ai/api-keys`). Never write or print keys.
- **Price first:** Always run `vidlab estimate` before `vidlab run`, show the price, and set `--max-price`. Failed calls cost `$0.00`.

## Workflow: stills first, then motion

### 1. Pick the right live image model for the style

Never guess model IDs or params from memory — inspect live models first:

```bash
vidlab models --kind image
vidlab model <model-id>
```

- For stylized 3D / Pixar-like characters, claymation, comic, or product-led animation frames, pick an `operational` image model that accepts reference `images` (so you can lock character and product consistency across scenes).
- Check `vidlab model <id>` for exact supported fields (`aspect_ratio`, `images`, `resolution`, etc.).

### 2. Design the starting frame with taste (not generic AI slop)

Every animated starting frame prompt should nail five concrete visual choices:

1. **Exact medium & tactile material:** e.g. *"stylized 3D animated feature film frame with soft subsurface skin shading, woven fabric fibers, and miniature tactile props"* or *"handmade stop-motion claymation with subtle thumbprint texture on matte polymer clay"*.
2. **Expressive character beat (mid-action, not stiff front pose):** an unmistakable emotion or physical gesture in frame 1 (leaning forward mid-realization, squinting at a glowing alarm clock at 3:12 AM, clutching an oversized coffee mug).
3. **Readable silhouette & depth:** clean foreground subject, uncluttered mid-ground, soft depth-of-field background with a deliberate 2–3 color palette instead of muddy neon gradients.
4. **Product integration (if an ad):** upload the real product photo via `--image ./product.png` so packaging and colors stay faithful instead of hallucinated.
5. **Clean composition for motion:** leave breathing room around the character so the video model has space to move hands, camera, or props without clipping the edges.

### 3. Generate & approve the character sheet / starting frames

```bash
# Price first (free)
vidlab estimate <image-model> \
  --prompt "stylized 3D animated feature film still, tired sleepy dad in a cozy dim kitchen at 3am staring at an alarm clock, holding the product bottle, warm amber bedside glow against deep navy shadows, expressive oversized eyes, tactile knit sweater" \
  --image ./product.png --aspect-ratio 9:16

# Generate starting frame
vidlab run <image-model> \
  --prompt "stylized 3D animated feature film still, tired sleepy dad in a cozy dim kitchen at 3am staring at an alarm clock, holding the product bottle, warm amber bedside glow against deep navy shadows, expressive oversized eyes, tactile knit sweater" \
  --image ./product.png --aspect-ratio 9:16 --max-price 0.15 --wait --out scene-01-frame.png
```

Reuse `scene-01-frame.png` as a reference `--image` when generating scenes 2, 3, and 4 so the character stays consistent across the entire ad.

### 4. Animate the approved starting frames

Pass each approved still directly into a live video model (`vidlab models --kind video`) and write a **motion-only prompt** (the still already defines the character, style, and set):

- **`seedance-2.5`** (480p `$0.09/s`, 720p `$0.21/s`, 1080p `$0.52/s`): best for complex character acting, multi-shot timing, and reference-driven motion.
- **`gemini-omni-1.2-flash`** (360p `$0.019/s`, 720p `$0.044/s`, 1080p `$0.049/s`): fastest, lowest-cost option for rapid style tests and high-volume animation clips.
- **`kling-4.0`** (720p `$0.135/s`, 1080p `$0.20/s`): crisp camera motion and expressive 3D animation acting.

```bash
vidlab estimate seedance-2.5 \
  --prompt "slow camera push-in, he sighs, blinks heavily, then looks down at the bottle as a soft warm smile spreads across his face" \
  --image ./scene-01-frame.png --duration 5 --resolution 720p

vidlab run seedance-2.5 \
  --prompt "slow camera push-in, he sighs, blinks heavily, then looks down at the bottle as a soft warm smile spreads across his face" \
  --image ./scene-01-frame.png --duration 5 --resolution 720p --max-price 1.20 --wait --out scene-01.mp4
```

### 5. Or run a full animated ad end-to-end with VidLab Systems

If the user wants a complete, multi-scene animated ad generated with script and frame checkpoints:

```bash
vidlab systems
vidlab system run animation-ad "30s stylized 3D animated ad for my sleep gummies" --image ./product.png --wait
# Also available: song-ad, whiteboard-explainer
```

`vidlab system run --wait` pauses at checkpoints (script, frames, first clip) and prints the exact `vidlab system approve` or `vidlab system reply` command to continue.
