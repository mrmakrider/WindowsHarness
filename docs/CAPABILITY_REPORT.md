# Windows Harness — Capability Self-Assessment

> Generated: 2026-11-02T15:09:09.127Z  
> Workspace: `D:\D\Windows Harness`

## 1. Environment

| Metric | Value |
| --- | --- |
| OS | win32 (x64) |
| Host | kwcmtlp25004 |
| Node | v24.11.0 |
| CPU | 12 cores |
| RAM | 15.60 GB |
| Uptime | 7.1 h |
| Git branch | main (dirty) |
| App version | 1.1.0 |

## 2. Agent Tools

**64 registered tools:**

```
read_file, write_file, edit_file, apply_patch, list_dir, search_files, grep, file_info, move_file, delete_file, shell, shell_background, git_status, git_diff, git_commit, git_log, git_pull, git_push, git_clone, git_branch, git_checkout, git_reset, git_stash, web_search, fetch_web_page, http_request, fuzzy_edit, run_tests, code_lint, symbol_search, secret_scan, skill_execute, system_info, dependency_audit, create_artifact, doctor, ask_user, todo_write, todo_read, memory_store, memory_recall, memory_list, memory_forget, memory_stats, context_status, repomap, browser_navigate, browser_new_tab, browser_list_tabs, browser_switch_tab, browser_close_tab, browser_click, browser_type, browser_press_key, browser_scroll, browser_get_dom, browser_get_text, browser_screenshot, browser_eval, browser_get_logs, browser_wait_for, browser_back, browser_forward, browser_refresh, browser_click_coords, browser_type_text, browser_select_option, browser_key_combination
```

## 3. Skills

Count: 0

## 4. Cost Ledger

```json
{
  "totalCalls": 0,
  "totalInputTokens": 0,
  "totalOutputTokens": 0,
  "totalTokens": 0,
  "totalCostUsd": 0,
  "byProvider": {},
  "byModel": {}
}
```

## 5. Dependency Security Audit

Audit failed: npm audit produced no output (npm/package-lock unavailable?)

## 6. Review Cadence & Next Steps

- Re-run this report weekly or before each release; diff it against the previous run.
- Track open gaps in `docs/CAPABILITY_REVIEW.md` (semantic search, LLM tracing, MCP registry discovery, evals).
- Verify every claimed capability end-to-end; never assume an implementation works because it is documented.