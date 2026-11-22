# AGENTS.md - Development Rules for Windows Harness

> This file provides project context, build commands, and architectural rules for Windows Harness AI Agent.

## 1. Project Overview
- **Project Name:** Windows Harness
- **Primary Environment:** Microsoft Windows (PowerShell)
- **Tech Stack:** Node.js / JavaScript / TypeScript

## 2. Common Commands
- Start: `npm start` or `npm run start`
- Test: `npm test`
- Lint: `npm run lint`

## 3. Code & Architecture Guidelines
- Always explore files using `search_files` or `grep` before making changes.
- Prefer `edit_file` for targeted updates; use `write_file` when creating new components.
- Run tests or builds via `shell` to verify changes before completing tasks.
- Keep components modular and maintainable.
- Respect existing code formatting and styling conventions.

## 4. Windows Development Specifics
- Shell commands run in `powershell.exe`. Use valid PowerShell syntax.
- Paths should use forward slashes or standard Windows relative paths.
