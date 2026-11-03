# Image Prompting Technique Diversity Atlas

Synthesized from Media.io's prompt library across five visual categories. Each
category contributes a distinct *skill*. Use the reusable vocabularies below to
augment any prompt (via the `bing-brief.mjs` overrides or `buildEditPrompt`).

## 1. Category skills

| Category | Core skill | Signature cue |
|---|---|---|
| **Travel / portrait-edit** | Identity-locking | "carefully preserve ... identity details" (see PROMPT-BEST-PRACTICES.md §8a) |
| **Scene / skyline** | Camera-hardware realism | `Sony A7R IV`, `50mm f/1.8`, atmosphere + color grade |
| **Food styling** | Table-top art direction | Plate/table/props → light → angle → mood |
| **Rooftop portrait** | Portrait lighting + framing | Golden-hour rim, eye-level half-body, micro-motion |
| **Luxury / editorial** | Lifestyle staging | Magazine vibe: floor-to-ceiling, direct flash, premium tailoring |

## 2. Lighting-setup lexicon (by genre)

| Setup | Where to use |
|---|---|
| Golden-hour rim (backlit, warm low sun) | portraits, travel, yacht |
| Blue-hour key light + city bokeh | rooftop night, city |
| Neon night + soft fill | urban night, diner |
| Low-key cinematic side light, deep shadows | steak, noir, drama |
| Soft window light | interiors, brunch, penthouse |
| Direct on-camera flash, crisp shadows | luxury lobby, street editorial |
| Tungsten + soft fill | food close-up, backstage |
| Candlelit / warm ambience bokeh | dessert, champagne toast |
| Midday hard light, crisp shadows | streetwear, sunglasses candid |
| Overcast soft, even light | old-money street, moody |

## 3. Framing / angle lexicon

- **Portrait height:** eye-level half-body, chest-up, close-up, three-quarter,
  waist-up, full-body vertical.
- **Food/product angles:** top-down flat lay, three-quarter close-up, low-angle
  hero, eye-level tight close-up, mid-toss dynamic.
- **Scene angles:** rooftop viewpoint, distant overlook (compressed), drone
  top-down tilt, waterfront promenade, bridge eye-level.

## 4. Color-grade lexicon

Warm & rich · pastel & airy · cinematic teal-magenta · moody high-contrast ·
cool-neutral · vivid pop · clean editorial · warm cinematic · glossy magazine ·
understated luxury.

## 5. Micro-detail triggers (sell realism)

Wind lifting hair · steam rising · water droplets · snowflakes in foreground ·
glossy reflections · pores/skin texture · condensation · motion-blurred
background · crisp strands frozen (fast shutter) · melted drips · crumbs.

## 6. Genre mood keywords

Steakhouse · izakaya · omakase · retro diner · holiday · film noir · quiet
luxury · old money · understated wealth · runway grit · editorial calm ·
cheerful summer · celebratory.

## 7. Working method (from Media.io guides)

- Change **one variable at a time** (lens focal length, time of day, bokeh
  strength, lighting style).
- Keep outfit/identity details consistent with the source photo.
- Generate 2–4 variations; pick the most natural face/hands/texture, then
  tweak a few words and re-run.

## 8. Tool hooks

- `bing-brief.mjs --lighting/--lens/--comp/--mood/--art` apply any lexicon.
- `buildEditPrompt({scene, outfit, lighting, mood, ratio})` for image-to-image
  edits.
- Full Bing flow: `docs/BING-WORKFLOW.md`.
