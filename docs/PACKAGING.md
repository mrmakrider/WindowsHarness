# Windows Harness — Self-Contained Packaging

The app can be shipped as a **portable, self-contained distribution** that
does **not** depend on a system Node.js or a system .NET runtime. It bundles
its own Node runtime (for the server) and a self-contained .NET launcher (which
resolves that bundled Node).

## What you get

- `dist/windows-harness/` — the staged, runnable app tree.
- `dist/windows-harness-portable.zip` — the same tree zipped for distribution.
- `dist/WindowsHarness-setup.exe` — a real Windows installer (Inno Setup),
  built from `installer/WindowsHarness.iss`, with Start-menu/desktop shortcuts
  and optional autostart.

## How it works

- `src-launcher/Program.cs` (the .NET launcher) locates `node.exe` in this
  order:
  1. `<install>\runtime\node.exe` (bundled — preferred),
  2. `<install>\node.exe`,
  3. the system `PATH`.
  It then runs `node.exe <install>\server\index.js --launch`.
- The launcher is published **self-contained** (`--self-contained true`), so it
  carries its own .NET runtime and works on a machine with no .NET installed.

## Build steps

Requires: PowerShell, .NET SDK 10, Node/npm (only to produce the bundle), and
Inno Setup 6 (only to compile the installer).

```powershell
# 1. Produces dist/windows-harness/ + dist/windows-harness-portable.zip
powershell -NoProfile -ExecutionPolicy Bypass -File .\scripts\package-portable.ps1

# 2. (Optional) Build the installer
ISCC .\installer\WindowsHarness.iss
```

The script stages the app (`server/`, `public/`, `chatbridge/`, `package.json`,
production `node_modules/`), downloads the pinned Node `win-x64` runtime into
`runtime/`, publishes the self-contained launcher, strips first-launch runtime
state, and zips everything.

> Note: `node_modules/` is copied from the current repo. Run `npm ci` first if
> you want a clean dependency set.

## Verify

To confirm the staged build runs standalone:

```powershell
# From the staged folder:
$env:PORT='38990'
& .\runtime\node.exe .\server\index.js
# then open http://127.0.0.1:38990/healthz
```

Or just run `.\WindowsHarness.exe` from the staged folder and open
`http://127.0.0.1:38888/` (the launcher opens the UI via Edge with `--launch`).

## Notes

- The distribution intentionally **excludes** `.harness-data/`,
  `browser-profile/`, `temp_repo/`, `coverage/`, and git metadata — these are
  generated at first launch and would otherwise bloat (or break) the archive.
- First launch creates user data under the installed directory
  (`.harness-data/`); this is the app's data root.
- The default port is `38888` (override with `PORT`).
