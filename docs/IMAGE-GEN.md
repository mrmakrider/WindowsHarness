# Image Generation

Windows Harness ships two complementary ways to create images, both of which
drop files into `generated-images/` — a folder the engine serves statically, so
anything in it can be referenced inline from docs and chat replies:

```markdown
![title](generated-images/<file>.jpg)
```

## 1. Bing Image Creator (free · highest quality · human-in-the-loop)

Bing Image Creator runs on **DALL·E 3** — free and the best zero-cost quality,
but it has **no public API**, and Microsoft's terms prohibit automation/scraping.
So the intended flow is:

```
node scripts/bing-brief.mjs --subject "..." [--style ...] [--ratio ...]
```

It prints a photography-grade prompt, a target filename, and the Markdown
reference line. Then:

1. Copy the prompt into `bing.com/images/create`.
2. Click **Generate** — the results page exposes full-resolution image URLs.
3. Download the best variation into `generated-images/` with the helper:

   ```
   node scripts/bing-download.mjs "<result-url>" --slug <name>
   ```

   The helper verifies the bytes are a real image (JPEG/PNG/GIF/WebP), saves
   under `generated-images/<name>.<ext>`, and prints the inline reference.

   > 🔧 If Node's native `fetch` is blocked by the CDN (e.g. `th.bing.com`),
   > the helper automatically falls back to PowerShell's `Invoke-WebRequest`.

> ⚠️ Aspect ratio: Bing's UI only offers **1:1, 3:2, 2:3** (no 4:3 / 16:9).
> The brief auto-maps unsupported ratios to the nearest supported option and
> prints a note, so the prompt always matches what Bing actually produces.

Styles: `photo`, `wildlife`, `product`, `editorial`, `cinematic`, `portrait`,
`landscape`, `logo`, `concept`, `wallpaper`. Run
`node scripts/bing-brief.mjs --list-styles`.

## 1b. Musely-mode (wrapper — replicates Musely.ai's product layer)

`scripts/musely-style.mjs` reproduces the *product layer* that sites like
Musely.ai add on top of raw diffusion models — no website required. It composes
with the providers below (free keyless Pollinations by default) and performs:

1. **Prompt tokenizing** — probes for lighting / camera / color tokens
   (Musely's "Advanced Settings" dropdowns) and injects them as control text.
2. **Style-preset injection** — 12+ curated presets (photorealistic, anime,
   watercolor, 3D, line-art, cyberpunk, steampunk, fantasy, vintage-photo,
   minimalist-icon, oil-painting, digital-painting) appended to the prompt +
   a matching negative prompt.
3. **Multi-variation** — 4 images by default from a common seed space.
4. **Best-of selection** — largest file (detail/entropy) is flagged `best`.
5. **2K/4K upscale path** — re-renders the best variation at 2048×2048 via
   the provider (`--target 2k|4k`), or via a local upscaler if
   `UPSCALE_API_BASE` is set.

```powershell
node scripts/musely-style.mjs --prompt "a red-eyed tree frog on a dewy leaf" `
  --style photorealistic --variations 4 --target 2k --provider pollinations --model flux
node scripts/musely-style.mjs --list-styles   # list the 12+ presets
```

## 2. Programmatic generators (API-based · automatable)

Use these when you need images produced without a human in the loop.

| Provider | API key | Notes |
|---|---|---|
| Pollinations | none | 100% free & keyless; default |
| Cloudflare Workers AI | `CF_API_TOKEN` + `CF_ACCOUNT_ID` | Free tier 10k neurons/day |
| Hugging Face | `HF_TOKEN` | rate-limited free tier |
| OpenAI-compatible | `IMAGE_API_BASE` + `IMAGE_API_KEY` | e.g. OpenAI `dall-e-3` (~$0.04/image) |
| Microsoft MAI Image (Web) | *none* — requires a signed-in Microsoft account in the Harness browser | Generates via the microsoft.ai web UI, no API key |
| Microsoft MAI Image (CLI) | `MAI_FOUNDRY_ENDPOINT` + `MAI_FOUNDRY_KEY` | Azure AI Foundry image endpoint |
| EzMaker AI Image (Web) | *none* — free, no sign-up | Generates via the EzMaker playground (ezmaker.ai) in the Harness browser, no API key; may occasionally ask for a Cloudflare "Security verification" once |

```
node scripts/generate-image.mjs --prompt "a watercolor lighthouse at sunset" \
  --provider pollinations
# or: --provider cloudflare | huggingface | openai-compat | mai | ezmaker
```

**Microsoft MAI Image** has two paths:
- **App / agent — "Web" provider**: drives your signed-in Microsoft session in the
  Harness browser (open the browser tab and sign in on microsoft.ai once). No API
  key needed; generated images appear inline in the chat. The agent's
  `generate_image` tool and the app's 🎨 image generator both route MAI through
  this Web path — **never** Azure — and MAI Web is now the default image provider.
- **CLI (`--provider mai`)**: uses Azure AI Foundry (`MAI_FOUNDRY_ENDPOINT` +
  `MAI_FOUNDRY_KEY`). Default model `microsoft/mai-image-2.7` (override with
  `--model` or `MAI_API_MODEL`). The CLI is the only path that requires Azure
  credentials; it is not used by the app or the agent for MAI.
The UI's image generator (🎨) exposes it as a provider in both the Settings
and per-chat picker; generated images appear inline in the chat.

**EzMaker AI Image (Web)** is a free, no-sign-up alternative that mirrors the
MAI Web flow:
- The app / agent (`generate_image` tool) drives the **EzMaker playground**
  (`ezmaker.ai/ai-image-generator/#playground`) in the Harness browser, types the
  prompt, clicks Generate, waits for the result image, and downloads it into
  `generated-images/`. No API key.
- It appears as a provider in Settings and the per-chat picker (🎨).
- ⚠️ The free tier uses a **Cloudflare Turnstile "Security verification"**
  anti-bot check, especially after frequent automated use. The generator
  **auto-bypasses** it in two layers:
  1. **Free, no-key:** it dispatches a real human-like mouse click (CDP /
     Playwright `page.mouse`) at the checkbox coordinates to clear the widget.
  2. **Fallback (if a key is configured):** `CAPSOLVER_API_KEY`,
     `TWOCAPTCHA_API_KEY`, or `ANTICAPTCHA_API_KEY` (optionally
     `TURNSTILE_SOLVER`) — the token is fetched and injected automatically.
  - Optionally set `EZMAKER_PROXY_SERVER` (+ user/pass) to a residential/sticky
    proxy to raise the egress IP reputation and avoid triggering the challenge.
  - If both fail, the generator stops with a clear message asking you to
    complete the check once in the harness browser window (or at ezmaker.ai).

Manage keys with `node scripts/secret-box.mjs`; set defaults/budgets with
`node scripts/settings-console.mjs`.
