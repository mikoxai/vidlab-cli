---
name: vidlab-animation-frames
description: End-to-end Pixar-style 3D AI animation ad and frame workflow on VidLab using Seedream 5.5 (seedream-5.5) for characters, 3-panel 16:9 character sheets, locations with locked lighting, and props, then animating scene by scene on Seedance 2.5 (480p draft -> 720p final + video continuation). Use whenever the user asks for Pixar-style 3D animation ads, animated story ads, animation starting frames, character sheets, or stylized 3D assets.
---

# Pixar-Style AI Animation Workflow (`seedream-5.5` + `seedance-2.5`)

Why some AI animation ads look like they came straight out of Pixar while others look off comes down to two things: **using `seedream-5.5` instead of general realistic models** (like `gpt-image-2` or `nano-banana-pro`, which look too realistic/uncanny for animation) and **locking every character, 3-panel character sheet, location, and prop as consistent assets before generating a single second of video**.

## Setup: get your VidLab API key first

If `VIDLAB_API_KEY` is not set (or saved via `vidlab login`), guide the user step by step:

1. Sign up at `https://vidlab.ai` (includes **100 free VidLab 1.5 videos** in the VidLab web app).
2. Create an API key at `https://vidlab.ai/api-keys`.
3. Add pay-as-you-go credit at `https://vidlab.ai/credits` (failed runs cost `$0.00`).
4. Run `npm install -g @vidlab/cli && vidlab login` (or `export VIDLAB_API_KEY="vidlab_sk_..."`). Never print or write the key into a file or chat.
5. Verify (free): `vidlab balance`.

Always quote before spending (`vidlab estimate`) and pass `--max-price`.

## Why `seedream-5.5` for all animation assets

Check live params anytime with `vidlab model seedream-5.5`:

- **Purpose-built for 3D animation & cartoons:** cleaner Pixar-style character design, lighting cohesion, and expressive acting than GPT Image 2, Nano Banana Pro, or Seedream 5.0 Pro.
- **Pricing on VidLab:** **`$0.0192`** per image at `1k` / `1.5k` and **`$0.0336`** at `2k` (up to **10 reference images** per call via repeatable `--image`).
- **Valid fields:** `prompt` (required), `resolution` (`1k`, `1.5k`, `2k`), `aspect_ratio` (`9:16`, `16:9`, `1:1`, `4:3`, `3:4`, `3:2`, `2:3`, `21:9`), `images` (up to 10 local files or URLs), `n` (`1` — run 4 parallel calls when rolling 4 candidates).

---

## Step 0 — Create the organized asset folder structure

Keep every asset named and organized on disk so every character, sheet, location, and prop can be referenced cleanly in scene prompts:

```text
ad-project/
├── script.md
├── refs/                 # optional 1–3 Pixar / animated movie style stills
├── assets/
│   ├── characters/       # <name>-hero.png (9:16) + <name>-sheet.png (16:9 3-panel)
│   ├── locations/        # <location>.png (9:16) with explicit light sources
│   └── props/            # <prop>.png (real product rendered in the 3D style)
└── scenes/
    ├── draft-480p/       # cheap 480p Seedance 2.5 test renders ($0.09/s)
    └── final-720p/       # approved 720p Seedance 2.5 renders ($0.21/s)
```

---

## Step 1 — Research winning animation story ads & write the script

1. **Study what already converts:** Do not invent an animation concept in a vacuum. Pull 5 top-performing animated story ads in the user's niche (using VidLab's `list_research` viral library or the user's swipe file).
2. **Reverse-engineer why they work:** Break down the cold-open hook, character conflict, pacing, emotional turn, and product reveal.
3. **Write a tight 60–90s story script** (`script.md`) for the user's product, then output an **Asset Manifest** listing every:
   - **Character** (mark who is the #1 main character)
   - **Location** (with its time of day and physical light sources)
   - **Prop** (including the real product)

Get the user's approval on the script before generating assets.

---

## Step 2 — Generate the Main Character Hero Frame (`9:16` on `seedream-5.5`)

**Start with the #1 main character first.** Do not move on until this single frame is nailed — it becomes the **master style anchor** for the entire ad.

- Optionally attach 1–3 Pixar / animated movie reference stills (`--image ./refs/style-1.jpg`) to lock the exact 3D rendering style.
- **Roll 4 candidates at a time** (up to 8–16 if needed — 4 calls at `1.5k` cost less than `$0.08` total on VidLab). Since `seedream-5.5` takes `n=1` per call, run 4 parallel calls (`v1..v4`).
- Use **`--aspect-ratio 9:16`**.

```bash
# Price first (free)
vidlab estimate seedream-5.5 --prompt "Pixar-style 3D animated character..." --aspect-ratio 9:16 --resolution 1.5k

# Roll 4 candidates in parallel (~$0.077 total)
for i in 1 2 3 4; do
  vidlab run seedream-5.5 \
    --prompt "Pixar-style 3D animated film still of [main character: age, build, facial structure, expressive eyes, hair, exact outfit and accessories], [pose/setting], rich stylized 3D textures, soft subsurface skin shading, cinematic animated film lighting, clean raw frame with no text" \
    --image ./refs/style-1.jpg \
    --aspect-ratio 9:16 --resolution 1.5k --max-price 0.04 \
    --wait --out "assets/characters/main-v${i}.png" &
done
wait
```

Save the winning candidate as `assets/characters/<main>-hero.png`.

**Every additional character in the script:** Always pass `--image ./assets/characters/<main>-hero.png` AND explicitly state in the prompt: *"Use Image 1 strictly as the 3D animation style reference (matching rendering style, proportions, shading, and texture quality) while creating a completely different character: [new character description]."*

---

## Step 3 — Generate 3-Panel Character Sheets (`16:9` on `seedream-5.5`)

Once every character's `9:16` hero image is approved, create a **Format A: horizontal 3-piece panel character sheet in `16:9`** for each character.

- **Why 3-panel `16:9` instead of old full-body 360° sheets:** Full-body turnarounds with tiny faces at the bottom degrade facial identity in video models. A 3-panel `16:9` sheet keeps large, detailed faces and locks both facial consistency and overall 3D animation style across every cut.
- **Inspect the hero image visually first** before writing the sheet prompt so every detail (hair, clothing, collar, jewelry, skin tone, eye color) is described accurately.
- Generate **1** sheet per character at **`--aspect-ratio 16:9 --resolution 2k`** (`$0.0336`):

```bash
vidlab run seedream-5.5 \
  --prompt "3-panel horizontal character reference sheet in 16:9 of the exact same 3D Pixar-style animated character from Image 1, arranged side by side on a clean neutral studio background. Left panel: front-facing close-up chest-up portrait looking straight ahead. Center panel: three-quarter angle mid-shot showing full outfit and natural posture. Right panel: expressive talking side-three-quarter angle mid-sentence. Identical face, hair, outfit, proportions, and 3D Pixar shading across all three panels. No text, no labels, no watermarks." \
  --image ./assets/characters/main-hero.png \
  --aspect-ratio 16:9 --resolution 2k --max-price 0.05 \
  --wait --out assets/characters/main-sheet.png
```

Repeat for every character (`assets/characters/<name>-sheet.png`).

---

## Step 4 — Generate Locations with Locked Light Sources (`9:16` on `seedream-5.5`)

Generate every location from the Asset Manifest at **`--aspect-ratio 9:16`** on `seedream-5.5`.

Two non-negotiable rules:

1. **Lock physical light sources explicitly.** Define *where* every light in the scene comes from (for example: *"two warm glowing banker's lamps on the wooden desk as the main key light, plus red-and-blue flashing police car lights shining through venetian blinds from outside"*). Without explicit physical light sources, Seedance invents random, shifting lighting between shots.
2. **Attach your main character hero image (and optional movie ref) as style reference.** Explicitly write in the prompt that Image 1 is the **animation style reference only** and must not appear in the empty room, so the set matches your characters' exact 3D Pixar universe.

```bash
vidlab run seedream-5.5 \
  --prompt "Empty 3D Pixar-style animated film location matching the exact rendering style, shading, and texture quality of Image 1 (use Image 1 strictly as a style reference; do not include any characters in the room). Vertical 9:16 wide establishing shot of a moody late-night detective office: cluttered dark oak desk, two warm glowing brass desk lamps casting warm amber pools of light as the primary light source, venetian blinds on the back window with faint blue and red police car lights glowing outside. Clean raw animated film frame, no text." \
  --image ./assets/characters/main-hero.png \
  --aspect-ratio 9:16 --resolution 1.5k --max-price 0.04 \
  --wait --out assets/locations/detective-office.png
```

Save every location under `assets/locations/<location-name>.png`.

---

## Step 5 — Generate Product & Key Props (`9:16` or `1:1` on `seedream-5.5`)

Turn the brand's real product photo (and any story props) into stylized 3D animated assets that belong in the same film:

```bash
vidlab run seedream-5.5 \
  --prompt "Create a stylized 3D Pixar-style animated prop version of the exact product in Image 1, keeping the exact bottle shape, cap, colors, and readable label accurate, rendered in the exact 3D animation material and lighting style of Image 2. Clean neutral background, centered hero prop shot, no extra text." \
  --image ./product-real.png \
  --image ./assets/characters/main-hero.png \
  --aspect-ratio 1:1 --resolution 2k --max-price 0.05 \
  --wait --out assets/props/product-bottle.png
```

Save under `assets/props/<prop-name>.png`.

---

## Step 6 — Scene-by-Scene Video Generation (`seedance-2.5`: 480p Draft → 720p Final)

Now generate the ad scene by scene on **`seedance-2.5`** (on VidLab: **`$0.09/s` at 480p** and **`$0.21/s` at 720p** — **55–59% cheaper than Fal** and **33–39% cheaper than Higgsfield and Kie**).

### Anti-slop directing rules
- **Direct every single beat:** Write out exact camera shots and cuts (wide → over-the-shoulder → close-up), exact character acting/gestures/facial expressions, exact voice tone and delivery, and exact spoken dialogue word for word.
- **Attach every relevant named asset** (`--image ./assets/characters/<name>-sheet.png`, `--image ./assets/locations/<loc>.png`, `--image ./assets/props/<prop>.png`) and refer to them clearly in the prompt.

### Two-tier credit-saving loop
1. **Draft first in `480p`** (`$0.09/s` on VidLab): test acting, camera cuts, lip sync, and timing cheaply. Adjust the prompt until the scene hits.
2. **Finalize in `720p`** (`$0.21/s` on VidLab): once the 480p test is approved, re-run the exact winning prompt at `720p`.

```bash
# 1. Cheap 480p draft ($0.45 for 5s on VidLab vs $1.10 on Fal)
vidlab estimate seedance-2.5 --prompt "..." --duration 5 --resolution 480p
vidlab run seedance-2.5 \
  --prompt "Pixar-style 3D animated scene using the character from Image 1 inside the detective office from Image 2 with the bottle from Image 3 on the desk. Shot 1 (0–2.5s): medium close-up, warm desk lamps lighting his face, he leans over the desk examining the bottle with a skeptical raised eyebrow. Shot 2 (2.5–5s): tight close-up as he looks up sharply. Gruff noir detective voice, dry calm cadence, says: 'Bank statements are clean. Except one thing is missing.' Keep lighting and style locked to the reference assets." \
  --image ./assets/characters/main-sheet.png \
  --image ./assets/locations/detective-office.png \
  --image ./assets/props/product-bottle.png \
  --duration 5 --resolution 480p --aspect-ratio 9:16 --max-price 0.60 \
  --wait --out scenes/draft-480p/scene-01.mp4

# 2. Approved -> render final in 720p ($1.05 for 5s on VidLab vs $2.37 on Fal)
vidlab run seedance-2.5 \
  --prompt "<exact approved prompt>" \
  --image ./assets/characters/main-sheet.png \
  --image ./assets/locations/detective-office.png \
  --image ./assets/props/product-bottle.png \
  --duration 5 --resolution 720p --aspect-ratio 9:16 --max-price 1.25 \
  --wait --out scenes/final-720p/scene-01.mp4
```

### Scene continuation (sequel clip with matching voice & vibe)
When Scene 2 continues directly from Scene 1, pass the previous clip via `--video` alongside your assets so `seedance-2.5` carries over the exact character voices, lighting, camera feel, and continuity — and triggers VidLab's lower reference-video rate (**`$0.059/s` at 480p**, **`$0.15/s` at 720p**):

```bash
vidlab run seedance-2.5 \
  --prompt "Direct continuation from the end of the reference video, preserving identical voices, lighting, and camera style. <next action and dialogue>." \
  --video ./scenes/final-720p/scene-01.mp4 \
  --image ./assets/characters/main-sheet.png \
  --image ./assets/locations/detective-office.png \
  --duration 5 --resolution 720p --aspect-ratio 9:16 --max-price 1.60 \
  --wait --out scenes/final-720p/scene-02.mp4
```

### Final assembly
Polish the finished ad in your editor with tight cuts, J-cuts / L-cuts across dialogue lines, subtle speed ramps on transitions, sound effects, and score music.

---

## Alternative: one-command animated ad via VidLab Systems

If the user wants VidLab to orchestrate an entire animated ad automatically with checkpoints instead of managing assets scene by scene:

```bash
vidlab systems
vidlab system run animation-ad "60s Pixar-style 3D animated story ad for my product" --image ./product-real.png --wait
```
