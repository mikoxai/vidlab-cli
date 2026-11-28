# VidLab API Price Comparison (VidLab vs Kie, Higgsfield, Fal, Sunra, Sume)

All numbers below are pulled directly from VidLab's live public comparison endpoint:

```bash
curl -s https://vidlab.ai/v1/compare
```

No API key is required to query `GET https://vidlab.ai/v1/compare`, `GET https://vidlab.ai/v1/models`, or `POST https://vidlab.ai/v1/estimate`. You pay per successful generation from one prepaid balance — **failed runs cost $0.00**, with no subscription or seat fees.

> **100 Free VidLab 1.5 Videos:** Every VidLab account includes **100 free videos on VidLab 1.5** inside the VidLab web app at [vidlab.ai](https://vidlab.ai). API and CLI calls to `vidlab-video-flash` (VidLab 1.5) bill from your prepaid API wallet at **$0.02/sec** (`$0.20` per 10-second video).

*(Competitor rates last checked by VidLab on 2026-11-01 / 2026-11-02; always check `GET https://vidlab.ai/v1/compare` or [vidlab.ai/pricing](https://vidlab.ai/pricing) for live updates.)*

---

## Video Models (USD per second)

### Seedance 2.5 (`seedance-2.5`) — Text / Image to Video

| Platform | 480p | 720p | 1080p |
| --- | ---: | ---: | ---: |
| **VidLab** | **$0.09** | **$0.21** | **$0.52** |
| Sunra | $0.1028 | $0.231 | — |
| Sume | $0.1028 | $0.2312 | $0.5686 |
| Kie | $0.14 | $0.315 | $0.79 |
| Higgsfield | $0.147 | $0.343 | $0.784 |
| Fal | $0.2205 | $0.473 | $1.164 |

**Savings on Seedance 2.5:** **55–59% cheaper than Fal**, **34–39% cheaper than Higgsfield**, and **33–36% cheaper than Kie**.

### Seedance 2.5 (`seedance-2.5`) — Reference Video

| Platform | 480p | 720p | 1080p |
| --- | ---: | ---: | ---: |
| **VidLab** | **$0.059** | **$0.15** | **$0.34** |
| Kie | $0.085 | $0.19 | $0.475 |
| Higgsfield | $0.147 | $0.343 | $0.784 |

### Seedance 2.0 (`seedance-2.0`)

| Platform | 480p | 720p | 1080p | 4K |
| --- | ---: | ---: | ---: | ---: |
| **VidLab** | **$0.08** | **$0.15** | **$0.40** | **$0.83** |
| Kie | $0.095 | $0.205 | $0.51 | $1.04 |
| Higgsfield | — | $0.294 | $0.588 | $1.274 |
| Fal | — | $0.3034 | $0.682 | — |

### Gemini Omni 1.1 Flash (`gemini-omni-1.1-flash`)

| Platform | 360p | 720p | 1080p |
| --- | ---: | ---: | ---: |
| **VidLab** | **$0.043** | **$0.071** | **$0.071** |
| Higgsfield | $0.049 | $0.147 | $0.2205 |

*(Plus **Gemini Omni 1.2 Flash** (`gemini-omni-1.2-flash`) is live on VidLab at **$0.019/s** (360p), **$0.044/s** (720p), **$0.049/s** (1080p), and **$0.10/s** (4K).)*

### Grok Imagine Video 1.5 (`grok-imagine-video-1.5`)

| Platform | 480p | 720p | 1080p |
| --- | ---: | ---: | ---: |
| **VidLab** | **$0.04** | **$0.07** | **$0.13** |
| Fal | $0.08 | $0.14 | $0.25 |
| Sume | $0.08 | $0.14 | — |
| Higgsfield | $0.1225 | $0.2205 | $0.392 |

### Wan 3.0 (`wan-3.0`)

| Platform | 480p | 720p | 1080p |
| --- | ---: | ---: | ---: |
| **VidLab** | **$0.04** | **$0.07** | **$0.14** |
| Fal | $0.05 | $0.10 | $0.20 |
| Sume | $0.05 | $0.10 | $0.20 |
| Sunra | $0.10 | $0.10 | $0.20 |
| Higgsfield | — | $0.08575 | — |

---

## Image Models (USD per image)

### Nano Banana Pro (`nano-banana-pro`)

| Platform | 1K | 2K | 4K |
| --- | ---: | ---: | ---: |
| **VidLab** | **$0.04** | **$0.04** | **$0.08** |
| Kie | $0.09 | $0.09 | $0.12 |
| Higgsfield | $0.098 | $0.098 | $0.196 |
| Sume | $0.135 | $0.135 | $0.24 |
| Fal | $0.15 | $0.15 | $0.30 |

### Nano Banana 2 (`nano-banana-2`)

| Platform | 1K | 2K | 4K |
| --- | ---: | ---: | ---: |
| **VidLab** | **$0.03** | **$0.03** | **$0.04** |
| Kie | $0.04 | $0.06 | $0.09 |
| Higgsfield | $0.0735 | $0.098 | $0.147 |
| Fal | $0.08 | $0.12 | $0.16 |

### Seedream 5.0 Pro (`seedream-5.0-pro`)

| Platform | 1K | 1.5K | 2K |
| --- | ---: | ---: | ---: |
| **VidLab** | **$0.04** | **$0.04** | **$0.04** |
| Sume | $0.045 | — | $0.09 |
| Sunra | $0.045 | — | $0.09 |
| Fal | $0.0675 | $0.0675 | $0.135 |
| Higgsfield | — | — | $0.147 |

### GPT Image 2.5 Flare & Sunburst (`gpt-image-2.5-flare`, `gpt-image-2.5-sunburst`)

| Platform | 1K | 2K | 4K |
| --- | ---: | ---: | ---: |
| **VidLab** | **$0.02** | **$0.02** | **$0.03** |
| Fal | $0.21072 | $0.2211 | $0.40026 |

---

## VidLab's Own Exclusive Models

| Model | ID | Price | Highlights |
| --- | --- | ---: | --- |
| **VidLab UGC Image 1** | `ugc-image-1` | **$0.09 / image** | Realistic 4K phone-shot UGC people, reference images (`person`/`product`), and photo editing |
| **VidLab 1.5** | `vidlab-video-flash` | **$0.02 / sec** *(+ 100 free videos in web app)* | Fast 10s video from text, start frame, or Talking Video (script + optional voice reference) |
| **VidLab 2** | `vidlab-video-2` | **$0.221 / sec** (720p) · **$0.377 / sec** (1080p) | Fast video with start/end frames, 5–15s, native audio |
