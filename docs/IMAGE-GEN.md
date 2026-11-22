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

```
node scripts/generate-image.mjs --prompt "a watercolor lighthouse at sunset" \
  --provider pollinations
# or: --provider cloudflare | huggingface | openai-compat | mai | mai
```

**Microsoft MAI Image** has two paths:
- **App — "Web" provider**: drives your signed-in Microsoft session in the Harness
  browser (open the browser tab and sign in on microsoft.ai once). No API key
  needed; generated images appear inline in the chat.
- **CLI (`--provider mai`)**: uses Azure AI Foundry (`MAI_FOUNDRY_ENDPOINT` +
  `MAI_FOUNDRY_KEY`). Default model `microsoft/mai-image-2.7` (override with
  `--model` or `MAI_API_MODEL`).
The UI's image generator (🎨) exposes it as a provider in both the Settings
and per-chat picker; generated images appear inline in the chat.

Manage keys with `node scripts/secret-box.mjs`; set defaults/budgets with
`node scripts/settings-console.mjs`.
