# Bing Image Visual Workflow

End-to-end, tested procedure for producing an image with **Bing Image Creator**
(DALL·E 3, free) and landing it in `generated-images/` for inline use.

## Tools

| Tool | Purpose |
|---|---|
| `scripts/bing-brief.mjs` | Build a photography-grade prompt + filename slug |
| `scripts/bing-download.mjs` | Download a result URL, validate magic bytes, save |
| `docs/IMAGE-GEN.md` | Overview of all image pipelines |

## Steps

1. **Brief** — `node scripts/bing-brief.mjs --subject "..." --style wildlife --ratio 3:2 --json`
   → use `prompt` and `ratio` from the JSON.

2. **Open** — `https://www.bing.com/images/create/ai-image-generator`.

3. **Type prompt** — into `textarea[name="gmc__textarea"]` (clear first).

4. **Set ratio** — click `div[role="combobox"]` (shows *Aspect Ratio: …*), select the `li` option.
   > ⚠️ Bing **persists the last ratio across sessions**. Always verify/set it each time
   > (e.g. after a vertical `2:3` request, reset to `3:2` for the next image).

5. **Generate** — the button text is `Generate`. Hit-test/coordinate clicks
   (`browser_click` / `browser_click_coords`) frequently fail because an invisible
   overlay covers the button (~1074,333). Reliable method: run JS in the page that
   finds the button by text and calls `.click()`:
   ```js
   Array.from(document.querySelectorAll('button')).find(b => b.innerText.trim() === 'Generate').click()
   ```
   Wait until `location.href` contains `/images/create/ai-image-generator/<slug>/…`.

6. **Collect result** — poll `document.querySelectorAll('img')` for `currentSrc`/`src`
   containing `th.bing.com/th/id/OIG`, **excluding** `qlt=` and `w=64`/`w=256`
   thumbnails. The full-resolution URL ends with `?pid=ImgGn`.

7. **Download** — `node scripts/bing-download.mjs "<url>" --slug <name>`
   > Node's native `fetch` is intermittently blocked by `th.bing.com`; the script
   > auto-falls-back to PowerShell `Invoke-WebRequest` (with `Tls12`).

8. **Validate** — `python -c "from PIL import Image; print(Image.open(...))"`
   → confirm dimensions match the requested aspect.

## Quirks

- Bing supports **only** `1:1 / 3:2 / 2:3`. `bing-brief.mjs` maps unsupported ratios:
  | Requested | Used |  | Requested | Used |
  |---|---|---|---|---|---|
  | `4:3` | `3:2` | | `4:5` | `2:3` |
  | `16:9` | `3:2` | | `9:16` | `2:3` |
  | `5:4` | `3:2` | | – | – |
- Bing returns **4 variations**; download the best.
- Programmatic `pollinations` provider caps at `768×768` even when `1024` is requested.
