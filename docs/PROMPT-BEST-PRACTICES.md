# AI Image Prompt Best Practices

Synthesized from Midjourney's official parameter reference, DALL·E 3
guidance, and the community photorealistic-prompting framework. Use this as
the source of truth when building any photo prompt in this workspace.

## 1. Prompt anatomy (build in this order)

```
1. SUBJECT    — what/who, key attributes, action/pose
2. SETTING    — environment, time of day, weather
3. LIGHTING   — type + direction + quality
4. CAMERA     — lens, focal length, aperture, depth of field
5. COMPOSITION — framing, perspective, negative space
6. MOOD/STYLE — tone, color grade, genre
7. QUALITY    — detail, resolution, sharpness
8. NEGATIVES  — what to avoid
```

> Write in **plain, natural sentences** (DALL·E 3 is a language model — it
> follows conversational detail better than keyword soup). Be **specific and
> positive**: say what you *want*, not what you don't (negatives are separate).

## 2. Photorealism trigger categories

| Category | Examples |
|---|---|
| Realism triggers | "hyperrealistic", "photorealistic", "candid", "natural", "documentary" |
| Camera / lens language | "shot on Nikon D850", "85mm prime lens", "f/1.8", "shallow depth of field" |
| Lighting | "golden hour", "Rembrandt lighting", "rim light", "softbox key light", "window light", "bokeh" |
| Texture / imperfections | "skin pores", "fine grain", "imperfections", "natural reflections", "film grain" |
| Color control | "natural color grading", "muted tones", "high dynamic range", "cinematic teal-and-orange" |
| Composition | "rule of thirds", "head-and-shoulders framing", "centered", "negative space", "feature framing" |
| Negative prompts | "no text", "no watermark", "no extra limbs", "no warped anatomy", "no oversaturation" |

## 3. Lens / camera lexicon (pick one per prompt)

| Lens | Effect |
|---|---|
| 16–24mm wide | expansive landscape, environmental context, dramatic perspective |
| 35mm | documentary / environmental portrait, natural look |
| 50mm | all-rounder, natural perspective, standard portrait |
| 85mm | portrait classic, flattering, background separation |
| 100mm macro | extreme close-up detail, texture |
| 135–200mm telephoto | wildlife / compressed backgrounds, subject isolation |
| f/1.4–2.8 | shallow depth of field → creamy bokeh |
| f/5.6–11 | deep focus, max detail |

## 4. Lighting lexicon

- **Golden hour / magic hour** — warm, low sun, long shadows.
- **Rembrandt** — classic portrait triangle on the shadowed cheek.
- **Rim / backlight** — separates subject from background.
- **Softbox / diffused** — soft, shadowless, product/studio look.
- **Window light** — soft directional, editorial.
- **Bokeh** — blurred background, shallow depth of field.
- **Low-key** — dark, moody, single light (cinematic portrait).
- **High-key** — bright, airy, minimal shadows.

## 5. Aspect ratio (Bing availability)

Bing only supports `1:1 / 3:2 / 2:3`. The brief tool auto-maps:
`4:3 → 3:2`, `16:9 → 3:2`, `4:5 → 2:3`, `9:16 → 2:3`, `5:4 → 3:2`.

## 6. Negative prompts (anti-artifact)

- `no text`, `no watermark`, `no signature`, `no logo`
- `no extra fingers/limbs`, `no warped anatomy`, `no distorted face`
- `no oversaturation`, `no plastic skin`, `no airbrushed look`
- `no clutter`, `no extra objects`

## 7. Worked example — "a dog wearing a jacket"

User says: *"a dog wearing a jacket with Bing"*

Best-practice prompt assembled from the anatomy above:

> **A corgi wearing a fitted denim jacket, standing on a sidewalk at golden hour,
> warm low sunlight, shallow depth of field, 85mm lens, f/1.8, subject eye
> sharp, natural color grading, hyperrealistic, fine fur and fabric texture,
> head-and-shoulders framing, centered, clean background, no text, no watermark,
> no extra objects, no warped anatomy**

Rules learned: give one concrete breed/pose, specific garment, a lighting
setting, a lens look, and negatives. Avoid vague "a dog in a jacket".

## 8. Media.io prompt-library grammar (reverse-engineered)

Analyzed `media.io/ai-prompts/` (791 prompts). Two template families:

### 8a. Image-to-image "reference-edit" — identity-lock template
For editing an uploaded photo while **preserving the person** (e.g. "put me in
Paris"). The skeleton is rigid; only scene/outfit/light/mood vary:

```
Based on the uploaded reference image, carefully preserve the person's facial
features, face shape, and identity details, then edit the uploaded photo into
{SCENE}, wearing {OUTFIT}. Keep the same person, pose, hairstyle, skin tone,
body proportions, and outfit logic while refining the background, lighting, and
mood. Use natural shadows, professional editorial detail, full subject
visibility, and photorealistic texture --ar 3:4
```

- **Identity anchors:** face shape, pose, hairstyle, skin tone, body
  proportions, outfit logic — all declared "same".
- **Only background / lighting / mood are allowed to change** — this is the
  core anti-drift technique.
- Ends with `--ar {ratio}` parameter.

### 8b. Text-to-image scene template — full camera hardware
```
Photorealistic {SUBJECT} at {TIME}, {SUBJECT DETAILS}, {WEATHER/ATMOSPHERE},
shot from {VIEWPOINT}, {CAMERA BODY}, {LENS mm} lens, f/{APERTURE},
{STYLE/COLOR GRADE}, {QUALITY} --ar 4:5
```
Key lexicon Media.io uses:
- **Camera bodies** for credibility: `Sony A7R IV`, `Canon EOS R5`,
  `Nikon Z8`, `Fujifilm GFX 100`, `Sony A1`, `Nikon D850`.
- **lenses+f-stops:** `50mm f/1.8`, `85mm f/2.0`, `135mm` (compressed),
  `70-200mm at 140mm f/4`, `35mm f/1.4`, `80mm f/4`, `100mm macro`.
- **Atmosphere:** fog, haze, snow, rain reflections, neon, golden hour, blue
  hour, sunrise, smog.
- **Color grades:** cinematic teal-and-magenta, moody, pastel gradient, HDR.

### 8c. The transferable skill
> **One prompt = one rigid skeleton + a few clearly-separated variable slots.**
> Lock the invariant (identity or subject), then vary only the scene/light/
> mood. Name concrete hardware, atmospheric conditions, and a color grade.
> Append the aspect-ratio parameter.

## 9. Diversity atlas
See `docs/PROMPT-TECHNIQUE-DIVERSITY.md` for cross-category lighting, framing,
color-grade, and micro-detail lexicons (food, rooftop, luxury, scene, travel).

## 10. Tool integration

- `scripts/bing-brief.mjs` composes prompts using these categories via its
  style catalog (`photo`, `wildlife`, `product`, `cinematic`, …). Override any
  component with `--lighting`, `--lens`, `--comp`, `--mood`, `--art` flags.
- `scripts/bing-download.mjs` handles download + validation.
- Full Bing browser flow (generate → collect URL → download) is documented in
  `docs/BING-WORKFLOW.md`.
