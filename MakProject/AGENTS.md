# AGENTS.md — Development Rules for MakProject

> This file provides project context, build commands, and architectural rules for Windows Harness AI Agent.

## 1. Project Overview
- **Project Name:** MakProject
- **Primary Environment:** Microsoft Windows (PowerShell)
- **Tech Stack:** General / Multi-language

## 2. Common Commands
- Build/Run: Check project documentation
- Test: Add project tests

## 3. Code & Architecture Guidelines
- Always explore files using `search_files` or `grep` before making changes.
- Prefer `edit_file` for targeted updates; use `write_file` when creating new components.
- Run tests or builds via `shell` to verify changes before completing tasks.
- Keep components modular and maintainable.
- Respect existing code formatting and styling conventions.

## 4. Windows Development Specifics
- Shell commands run in `powershell.exe`. Use valid PowerShell syntax.
- Paths should use forward slashes or standard Windows relative paths.
