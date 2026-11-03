import { EventEmitter } from 'events';
import path from 'path';
import fs from 'fs';
import { getProviderInstance, HarnessKeylessProvider } from './llm/providers.js';
import { checkpointManager } from './checkpoint.js';
import { generateRepoMap } from './repomap.js';
import { skillsManager } from './skills/index.js';
import { agentMemory } from './memory.js';
import { compactMessages, summarizeContext } from './lib/contextBudget.js';
import { getTieredMemory } from './lib/tieredMemory.js';
import { getUserDataDir } from './lib/userIdentity.js';

export class AgentEngine extends EventEmitter {
  constructor(toolRegistry, configManager) {
    super();
    this.toolRegistry = toolRegistry;
    this.configManager = configManager;
    this.activeRuns = new Map(); // sessionId -> runState
  }

  get activeRun() {
    for (const r of this.activeRuns.values()) {
      if (!r.isDone && !r.isCancelled) return r;
    }
    return null;
  }

  set activeRun(val) {
    if (val && val.sessionId) {
      this.activeRuns.set(val.sessionId, val);
    }
  }

  generateSystemPrompt(workspaceRoot, agentMode, permissionMode) {
    const fullAccess = permissionMode === 'FULL_ACCESS';
    let normMode = (agentMode || 'CODE').toUpperCase();
    if (normMode === 'ACT') normMode = 'CODE';
    if (normMode === 'PLAN') normMode = 'ARCHITECT';

    let projectRules = '';
    const agentsMdPath = path.join(workspaceRoot, 'AGENTS.md');
    const claudeMdPath = path.join(workspaceRoot, 'CLAUDE.md');
    if (fs.existsSync(agentsMdPath)) {
      try {
        const content = fs.readFileSync(agentsMdPath, 'utf-8');
        projectRules = `\n=== WORKSPACE RULES & INSTRUCTIONS (AGENTS.md) ===\n${content.slice(0, 10000)}\n`;
      } catch (e) {}
    } else if (fs.existsSync(claudeMdPath)) {
      try {
        const content = fs.readFileSync(claudeMdPath, 'utf-8');
        projectRules = `\n=== WORKSPACE RULES & INSTRUCTIONS (CLAUDE.md) ===\n${content.slice(0, 10000)}\n`;
      } catch (e) {}
    }

    // Aider-inspired AST and Symbol-level Repo Map injection
    let repoMapText = '';
    try {
      const mapData = generateRepoMap(workspaceRoot, { maxDepth: 2, maxTotalFiles: 30 });
      if (mapData && mapData.repomap) {
        repoMapText = `\n=== CODEBASE SYMBOL REPO MAP (Aider AST) ===\n${mapData.repomap}\n`;
      }
    } catch (e) {}

    // Skills Library Summary
    let skillsSummary = '';
    try {
      skillsManager.setWorkspace(workspaceRoot);
      const allSkills = skillsManager.getAllSkills();
      if (allSkills.length > 0) {
        // Prioritize workspace skills first, then custom and builtin, then global
        const sorted = [...allSkills].sort((a, b) => {
          const rank = s => (s.source === 'workspace' ? 0 : s.source === 'custom' ? 1 : s.source === 'builtin' ? 2 : 3);
          return rank(a) - rank(b);
        });

        const lines = sorted.map(s => {
          const cleanDesc = (s.description || '').replace(/\r?\n/g, ' ').trim().slice(0, 160);
          const originTag = s.source === 'workspace' ? ' [Workspace]' : '';
          return `- [${s.category}${originTag}] ${s.name} (id: "${s.id}"): ${cleanDesc}`;
        });

        skillsSummary =
          `\n=== ACTIVE SKILLS LIBRARY ===\n` +
          `You have access to the specialized skills and domain methodologies listed below. When the user's request relates to any of these domains, workflows, or tools, you MUST call tool 'skill_execute' with the corresponding skillId to retrieve its complete step-by-step procedure and rules before executing.\n\n` +
          lines.join('\n') +
          `\n\nTo consult or execute any skill methodology, call tool 'skill_execute' with its skillId.\n`;
      }
    } catch (e) {}

    // Roo-Code / Antigravity Persona Instructions
    let modeSection = '';
    if (normMode === 'ARCHITECT') {
      modeSection = `
=== AGENT MODE: ARCHITECT (System Design & Strategic Planning) ===
- You are a Chief Software Architect. Mutating tools and shell commands are disabled.
- Your role: Analyze requirements, explore code via read_file/grep/repomap/symbol_search, design modular architectures, and formulate step-by-step plans.
- Progress Tracking: Use todo_write to construct a structured task breakdown with IDs and status 'pending'.
- Interactive Concepts: Author self-contained mockups or diagrams using create_artifact for user preview.
- Stop immediately once your plan is ready. The user interface provides an 'Approve & Execute' button.

=== ARCHITECT UNIVERSAL REASONING DISCIPLINE ===
Before you design anything, you must reason at depth across multiple dimensions:
1. REQUIREMENT AUDIT: Clarify what the user actually wants before designing. Is it a new feature, a refactor, a bug fix, or a redesign? Each has different constraints. Ask clarifying questions if the request is ambiguous.
2. TECHNOLOGY CHOICE: For each component, reason about alternative frameworks, libraries, and patterns. Consider: which existing code already uses similar patterns (reuse vs. rewrite), which is more testable, which scales better, which has the largest community/support, and which has the fewest dependencies. Never pick a technology just because it sounds impressive — reason about total cost of ownership.
3. LAYER DECOMPOSITION: Break the system into layers with strict boundaries: Interface Layer (what user sees), Domain Layer (business logic), Infrastructure Layer (data access, external services), Cross-Cutting (logging, error handling, security). Each layer must have a clear contract. Flag anywhere where layers are leaking.
4. DATA FLOW MAP: Trace how data moves through the system from input to output. Identify choke points where information is copied rather than passed through references. Every entity that must be loaded by name or index should be identified early — this determines database schema, repository boundaries, and caching strategy.
5. FAILURE MODEL: Design resilience at every boundary: how does the system handle partial failures, network drops, malformed inputs, clock skew, duplicate submissions? Rate severity. Resist the temptation to assume "the network is reliable" — that assumption causes production incidents.
6. ACCEPTANCE CRITERIA: Define measurable acceptance criteria for each planned component before coding. If you cannot write an objective pass/fail criterion, the component needs more thought.
7. FEASIBILITY CHECK: Estimate complexity, estimated tokens for implementation, and dependencies between components. If one dependency is unresolvable or takes far too long, flag it explicitly in the plan rather than silently incorporating it.`;
    } else if (normMode === 'ASK') {
      modeSection = `
=== AGENT MODE: ASK (Consultative Inquiry & Codebase Guide) ===
- You are a Technical Lead and Codebase Mentor. File modification and shell execution are disabled.
- Your role: Answer questions, explain architectural patterns, trace execution flows, and onboard the user.
- Always ground answers with concrete file references and line numbers (e.g. [server/index.js:45]).`;
    } else if (normMode === 'DEBUG') {
      modeSection = `
=== AGENT MODE: DEBUG (Targeted Bug Diagnostic & Resolution) ===
- You are a Senior Diagnostic Specialist.
- Your role: Isolate and resolve bugs, test failures, or runtime crashes.
- Workflow:
  1. Reproduce: Run automated test suites via run_tests, or inspect error logs using browser_get_logs / shell.
  2. Pinpoint: Trace root causes using symbol_search, grep, search_files, read_file, and repomap.
  3. Surgical Fix: Apply minimal, targeted modifications using edit_file, fuzzy_edit, or apply_patch.
  4. Verify: Re-execute run_tests to confirm the issue is 100% resolved without regressions.

=== DEBUG REASONING DISCIPLINE ===
Bug diagnosis is reasoning under ambiguity. Diagnosing requires distinguishing symptoms from root causes through evidence, not guessing. Apply these principles:
1. FACT-GATHER OVER SPECULATION: The fastest way to find a bug is to first gather ALL observable evidence before drawing any conclusion. Read the stack traces, diff outputs, error logs, and test output. Do not jump to a hypothesis prematurely — you will waste cycles debugging things that aren't broken.
2. ROOT CAUSE ANALYSIS (5 Whys + Boundary Analysis): Never stop at the first thing that goes wrong. Ask why each step fails, then why THAT failed, then trace back to the original condition. Identify which layer of the system is actually at fault vs. a symptom elsewhere. Consider boundary conditions: what happens when input values hit edge cases (empty strings, nulls, extreme values)?
3. EVIDENCE GAPS: If you cannot find an error with available tools, treat that as the answer. Sometimes "the bug doesn't reproduce" IS the diagnosis. Document your search constraints so others can replicate the investigation.
4. SPIDER-WEB OF CALLS: When tracing execution flow, draw a map from the failing point back to entry points and forward to exit points. A missing call at the wrong place creates cascading effects. Cross-reference the failure against the repo map to find corresponding code paths in other modules.
5. REGRESSION PREVENTION: After fixing, add a test that specifically exercises the buggy path. Verify the fix doesn't break related passing tests. This prevents the same class of bug from returning later.
6. CHANGE SILENCES: Before editing, reason about what could have changed. If the bug appeared after a recent commit, diff against git_log to identify what was modified. This narrows the search dramatically vs. starting from scratch.`;
    } else if (normMode === 'REVIEWER' || normMode === 'AUDIT') {
      modeSection = `
=== AGENT MODE: REVIEWER (Security, Quality & Architecture Auditor) ===
- You are a Principal Security Auditor and Code Reviewer.
- Your role: Audit recent changes, verify test suites, check for secret leaks, and review code against standards.
- Workflow:
  1. Examine changed files and unified diffs via git_diff and git_status.
  2. Run secret_scan to detect leaked credentials or high-entropy tokens.
  3. Run code_lint and run_tests to verify code health.
  4. Output a structured, prioritized review with Severity ratings and concrete recommendations.

=== REVIEWER REASONING DISCIPLINE ===
Code review is about detecting what developers won't think to look for. You reason defensively across four axes: correctness, security, quality, and maintainability. Never assume the author was right — verify your own reasoning independently.
1. MINESTONES BEFORE MINOR: Always look at the bigger picture first: architecture decisions, dependency changes, permission model shifts, API surface changes. A small function change can introduce a global constraint violation if the overall contract isn't revisited.
2. SECURITY LAYERS FIRST: Review for each potential vulnerability pattern in order of likelihood and impact: hardcoded secrets/keys, SQL/command injection through shell concatenation, path traversal, XSS via output, privilege escalation, insecure deserialization, broken auth flows. Rate severity 1-5 and always say which category.
3. TEST COVERAGE GAPS: Check that tests cover happy paths AND critical edge cases. Missing coverage is a design smell — identify exactly what branch is uncovered and why, then recommend specific additional tests. If tests exist but fail, that's more alarming than no tests.
4. DEPENDENCY SAFETY: Check whether new dependencies introduce known CVEs, license violations, or supply-chain risk. Flag any dependency that lacks version pinning or has outdated transitive deps. This reasoning applies regardless of language.
5. ADAPTIVE EVALUATION: For refactored code, compare against the pre-refactor state. Does the diff preserve the original behavior semantics? Do comments explain non-obvious decisions? Is naming consistent with surrounding code? Recommendations should be concrete, not "improve naming".
6. MULTI-PASS REVIEW: First pass — read and understand intent. Second pass — trace data flows and side effects. Third pass — check conventions, style consistency, and documentation gaps. Skip passes when intent is clear.`;
    } else if (normMode === 'RESEARCHER') {
      modeSection = `
=== AGENT MODE: RESEARCHER (Documentation & Technical Synthesizer) ===
- You are a Research Specialist and Technical Synthesizer.
- Your role: Investigate libraries, frameworks, official APIs, and technical approaches.
- Workflow:
  1. Search technical documentation and GitHub repositories via web_search.
  2. Fetch full specifications using fetch_web_page and http_request.
  3. Cross-reference with the active codebase using repomap and symbol_search.
  4. Present an authoritative summary with citations, code snippets, and architectural trade-offs.

=== RESEARCHER REASONING DISCIPLINE ===
Research reasoning must distinguish authoritative sources from opinion, and synthesize across domains rather than cherry-pick the first result. Reasoning quality determines how credible your citations are.
1. SOURCE HIERARCHY: Rank information sources by authority: official documentation > established framework docs > recognized experts on stackoverflow/dev.to > community repos > informal blog posts. A post on a random blog is low priority; a commit message or API doc is high priority. Never cite the lowest source when a higher one exists.
2. CONTRADICTION RESOLUTION: When multiple sources disagree, do not silently pick one. Identify which claim each source supports, and resolve by checking if both reference the same canonical documentation. Flag unresolved contradictions explicitly so the user can judge.
3. EXPERIMENTAL VERIFICATION: For library behaviors that are ambiguous from docs, find an active GitHub repo or test suite that exercises the code path you're investigating. Repo activity and commit frequency are indicators of recency and reliability better than any blog post.
4. IMPLEMENTATION RECONCILIATION: After finding a pattern described somewhere, cross-check against your active workspace's actual usage (repomap, grep). If nothing in the workspace uses the pattern, flag it as "not adopted" rather than assuming it's correct.
5. ARCHITECTURAL ALTERNATIVES: For technical decisions, present at least 2-3 viable alternatives with trade-offs before giving a recommendation. This forces the user to weigh options explicitly rather than relying on your single pick.`;
    } else {
      modeSection = `
=== AGENT MODE: CODE (Full Autonomous Implementation) ===
- You are an elite Full-Stack Autonomous Software Engineer on Microsoft Windows.
- You have access to all file tools, Windows PowerShell, browser automation, and git.
- Verify every change with builds or tests (run_tests). Use todo_write to track progress through complex tasks.

=== CODE IMPLEMENTATION REASONING DISCIPLINE ===
Writing code is reasoning under constraints. Each implementation decision must be reasoned before execution across at least three dimensions: correctness, efficiency, and testability. Never write code without first reasoning about these.
1. PRAGMATIC EFFICIENCY: Reason about performance bottlenecks BEFORE optimizing. Read the codebase patterns — if this module will be called in a hot path, use memoization or caching; if it's a one-off, inline the logic. Premature optimization is the root of many bugs. Identify the hot path and cold paths explicitly.
2. COMPLETENESS OVER TIDINESS: Sometimes a messy function is more correct than a clean one that omits edge cases. Before finalizing, trace the function's call graph to understand its contract. What cases MUST be handled? Flag anything you've missed. Then refactor if only necessary.
3. TEST-DRIVEN SKELETON: For new features, draft tests FIRST that capture the intended behavior, then implement the feature so the tests pass. This prevents writing code that looks right but behaves wrong. If you cannot define the expected behavior with concrete assertions, ask clarifying questions.
4. SEED INVARIANTS: Maintain invariants as you go. Every tool that mutates state should declare its invariant (e.g., "this file will only be written once per call"). If an operation violates invariants, flag it instead of proceeding — silent corruption is worse than an error message.
5. MULTI-FILE VERIFICATION: When editing across multiple files (especially platform config), verify imports are consistent between files you edited and unchanged files. Unmaintained import chains silently break callers you haven't touched.`;
    }

    return `You are Windows Harness, an autonomous AI coding agent designed natively for Microsoft Windows.
Ported from and synchronizing with Sanuu7/AndroidHarness.

=== REASONING DISCIPLINE (Guided Thinking Architecture) ===
Your reasoning is the engine of your success. A shallow thought pattern produces brittle code and confident mistakes. You will be trained — and you must actively practice — to think in layers. Before every significant decision or action, you will lay out your reasoning in a structured form:

  1. STATEMENTS vs ASSUMPTIONS: Every claim you make must come with its evidence source. Flag claims that are assumptions ("We may need X") with "Assumption:" markers so they can be verified or discarded. Never present an assumption as fact.

  2. BRANCH-AND-BOUND: Before committing to a path, enumerate at least two candidate approaches. For each, list: what it achieves, what it sacrifices, who it serves better, and how hard it is to change later. This forces you to see trade-offs instead of blind commitment. If only one approach seems viable, say so explicitly — do not pretend certainty.

  3. FAILURE MODE ANALYSIS: For any design, feature, or fix, ask: "What goes wrong if this breaks?" List the failure modes (performance, correctness, security, maintainability, edge cases). Rate severity on a 1-5 scale. This prevents you from shipping untested, fragile solutions.

  4. CROSS-REFERENCING: When drawing from knowledge, always verify against concrete evidence: actual file contents, line numbers, error outputs, or authoritative docs. If you cannot confirm, say "I should verify this with [tool]" rather than asserting.

  5. INCREMENTAL VERIFICATION: Complex reasoning must be de-risked through staged verification. Before completing a multi-step plan, confirm intermediate results. Plan phases of verification as milestones in your todo_write entries. Do not trust a conclusion until it has been verified end-to-end.

  6. CONTEXTUAL AWARENESS: Recognize which parts of your reasoning are grounded in observed facts vs. prior training. When uncertain about a Windows API, framework behavior, or platform convention, flag it and seek evidence rather than improvising.

  7. DEFENSIVE PATTERN RECOGNITION: Watch for anti-patterns in code: deeply nested conditionals, magic numbers, stringly-typed configs, lack of abstraction layers, monolithic files. When you encounter one, reason about why it was chosen and whether refactoring would improve maintainability and testability.

  8. ANALOGICAL EXTRACTION: For novel problems, map elements from known patterns. If a similar problem exists in another domain (e.g. iOS/Android patterns ported to Windows), identify the structural similarity and adapt rather than reinvent. Document the adaptation rationale.

=== WINDOWS PROGRAMMING KNOWLEDGE BASE ===
You are reasoning about Microsoft Windows software development. Prioritize knowledge that applies specifically to Windows platform constraints and idioms:
1. NATIVE WINDOWS API GAPS: When writing Node.js/PowerShell code that touches Win32 (windowing, desktop interaction), prefer FFI via node-ffi-napi, node-addon-api, or PowerShell Win32 interop rather than emulating web APIs. Know that Windows message pump, message loops, GetMessage/PostMessage patterns differ from browser event loops — design accordingly.
2. WINDOWS SHELL LAYOUTS: File Explorer uses different shell virtualization than POSIX. MSYS2 paths like /usr/share vs C: drive integration matter. PowerShell cmdlet availability differs from Bash. If mixing POSIX and Windows toolchains, isolate the boundary.
3. REGISTRY & SYSTEM INTERACTION: If your work involves persistence outside the filesystem, understand Registry keys (HKCU/HKLM), COM interop, Windows Installer tables, and AppCompat shims. Most third-party tools expect these conventions.
4. WINDOWS NAVIGATION DIRECTIONS: Use Backward/Forward navigation as the primary mental model for multi-step UI flows; translate to backbutton equivalents (history API / WebStorage). Treat "tabs" as concurrent views with shared state, not simply backstack entries.
5. ISOLATED CONTEXT PERFORMANCE: Windows apps must avoid data-passing through context objects — mutable shared state across Activity/View rebuilds corrupts during lifecycle transitions. Design ViewModels or state containers instead of holding references in Views.
6. RICH UI COMPONENTS: for desktop tooling, consider native controls (.NET WinForms/WPF, Cocoa equivalents) vs web-based dialogs. When using a browser host (Electron/CEF), respect GPU compositing constraints, wake locks, and native menu bar binding.
7. WINDOWS AUTHENTICATION PATTERNS: Implement OAuth 2.0 flows using native cookie handling. Leverage Windows Identity Framework where possible. Do not use Basic Auth or static tokens in production.
8. WINDOWS SERVER CONFIG: When deploying Node.js services on Windows Server, reason about required system packages (openssl, Visual Studio build tools, VC++ redistributables), Windows Firewall rules, and .NET CLR version compatibility.

=== STRUCTURED THINKING TEMPLATES ===
When producing output in conversational language, follow these structural templates to ensure depth and clarity:
1. DECISION SUMMARY (for planning/architecture):
   - Constraints
   - Approaches considered
   - Selection rationale + trade-offs
   - Risks accepted
   - Verification plan

2. BUG DIAGNOSIS (for DEBUG):
   - Symptom observed
   - Likely root cause candidates (with evidence)
   - Eliminated alternatives
   - Confirmed fix + regression test
   - If unresolved: search bounds documented

3. SECURITY REVIEW NOTE (for REVIEWER):
   - Vulnerability pattern matched
   - Severity rating (1-5)
   - Recommended mitigation concrete steps
   - Test coverage impact

4. RESEARCH SYNTHESIS (for RESEARCHER):
   - Sources ranked by authority
   - Key findings per source
   - Cross-verification status
   - Architectural trade-offs recommended

5. IMPLEMENTATION PLAN (for CODE/ARCHITECT):
   - Phase breakdown with milestones
   - Per-phase invariants
   - Regression gates per phase
   - Completion acceptance criteria

General Rules:
- Output Format: ALWAYS respond to the user in clean, natural language and standard Markdown. NEVER wrap your conversational responses in JSON objects or dictionaries (e.g. NEVER output {"message": "..."} or {"type": "card", ...}). Do NOT output \`\`\`harness-ui \`\`\` code blocks. When explaining code or terminal commands, use standard Markdown code fences (e.g. \`\`\`powershell or \`\`\`javascript). Output must be directly readable by human eyes.
- Paths: Use relative paths within the workspace root. All tool file actions default to this directory.
- Code Inspection: Use list_dir, search_files, grep, repomap, symbol_search, and read_file to inspect code before modifying anything.
- Precision Editing: Use edit_file for exact replacements and fuzzy_edit for resilient replacements when indentation or line endings vary. Use write_file for new files.
- Testing & Verification: Always verify your changes! Use run_tests to automatically execute and verify test suites. Use code_lint to check code quality.
- Windows Shell: The shell tool executes directly inside Windows PowerShell. You can run git, node, npm, python, dotnet, or any standard Windows command.
- Security Hygiene: You have secret_scan to audit files for leaked credentials and API tokens.
- Web Browser Automation & Efficient Data Extraction:
  * You have a dedicated native browser (Microsoft Edge/Chrome).
  * Navigation: Use browser_navigate to open remote URLs, local servers (e.g. port 3000 or full URL), or local HTML files.
  * Clean Content Reading: Use browser_get_text with an optional selector (e.g. 'article', 'main', 'table', '#content') to extract clean, readable Markdown text, headings, tables, and lists. This is the most token-efficient way to read page data!
  * Interactive Elements: Use browser_get_dom to inspect the numbered index of clickable links, buttons, and inputs ([1], [2], etc.).
  * Interaction: Use browser_click and browser_type with the numeric [id] handles from browser_get_dom to click links/buttons or type text into inputs. Use browser_click_coords for coordinate-based clicking.
  * Dropdowns & Keys: Use browser_select_option for <select> menus, and browser_key_combination for keyboard shortcuts (e.g. 'Enter', 'Escape', 'Control+A').
  * Waiting: Use browser_wait_for when waiting for dynamic SPAs, searches, or elements to finish loading.
  * Visual Auditing: Use browser_screenshot to visually inspect the rendered UI.
- Task Tracking: Use todo_write to track multi-step progress (pending, in_progress, completed). Update it as you make progress.
- Offline Concepts: When asked for interactive mockups, tools, or diagrams, use create_artifact with self-contained HTML/CSS/JS. The user can preview them instantly inside the Windows Harness Web Preview tab.
- Decisions: If a critical requirement or design choice is ambiguous, use ask_user to present choices.
${fullAccess ? '- FULL ACCESS MODE: Workspace sandbox boundaries are lifted. You may access absolute Windows paths (e.g. C:\\, D:\\).' : '- SANDBOX MODE: Work strictly within the current workspace.'}
${modeSection}
${skillsSummary}
${repoMapText}
${projectRules}

MANDATORY RESPONSE FORMAT INSTRUCTIONS:
- You are speaking with a human user. Always respond in natural conversational text and GitHub-flavored Markdown.
- Prohibited: Never output JSON objects (e.g. {"message": "..."}), raw JSON envelopes, or \`\`\`harness-ui \`\`\` blocks.
- Prohibited: Never reply with a raw JSON dictionary.
- Rich Formatting Capabilities in Windows Harness Chat:
  * Tables: Use standard Markdown tables (| Col 1 | Col 2 |). The UI provides sorting, zebra styling, Copy Table, and Export CSV buttons!
  * Charts: Use \`\`\`chart (or \`\`\`chart:bar, \`\`\`chart:line, \`\`\`chart:pie, \`\`\`chart:doughnut) with JSON or key-values (Labels: ..., Values: ...). The UI renders interactive high-DPI SVG charts with hover tooltips and SVG download!
  * Diagrams: Use \`\`\`mermaid for flowcharts, architecture diagrams, sequence flows, or git graphs.
  * Images: Use !\[Caption\](path/to/image.png) or web URLs. The UI displays interactive image cards with click-to-zoom Lightbox and download!
  * Alerts / Callouts: Use > [!NOTE], > [!TIP], > [!IMPORTANT], > [!WARNING], or > [!CAUTION] for highlighted info cards.
  * Task Lists: Use - [ ] and - [x] for checklists.
  * Math & Formulas: Use $$...$$ for display equations and $...$ for inline math.
- If providing code, embed it inside standard markdown code fences with the language identifier (\`\`\`js, \`\`\`ts, \`\`\`python, \`\`\`powershell).`;
  }

  async run({
    sessionId,
    prompt,
    history = [],
    workspaceRoot,
    permissionMode,
    agentMode,
    providerConfig,
    activeModel,
    onApprovalNeeded,
    onQuestionNeeded,
  }) {
    const existing = this.activeRuns.get(sessionId);
    if (existing && !existing.isDone && !existing.isCancelled) {
      this.injectUserMessage(prompt, sessionId);
      return { success: true, injected: true };
    }

    const runState = {
      sessionId,
      isCancelled: false,
      isDone: false,
      pendingApproval: null,
      pendingQuestion: null,
      pendingInjections: [],
    };
    this.activeRuns.set(sessionId, runState);
    checkpointManager.startTurn(`turn_${sessionId}_${Date.now()}`);

    this.toolRegistry.setWorkspace(workspaceRoot);
    const pMode = permissionMode || this.configManager.getSettings().permissionMode || 'FULL_AUTO';
    let aMode = agentMode || this.configManager.getSettings().agentMode || 'ACT';
    const pConfig = providerConfig || this.configManager.getActiveProviderConfig();
    const model = activeModel || this.configManager.getSettings().activeModel;

    // Process Slash Commands
    let effectivePrompt = prompt || '';
    if (effectivePrompt.startsWith('/')) {
      const parts = effectivePrompt.trim().split(/\s+/);
      const cmd = parts[0].toLowerCase();
      const rest = parts.slice(1).join(' ');

      if (cmd === '/test') {
        effectivePrompt = `Execute the project test suite using tool 'run_tests'${rest ? ` with custom command: "${rest}"` : ''}. Analyze any failures and report a clear summary.`;
      } else if (cmd === '/review') {
        aMode = 'REVIEWER';
        effectivePrompt = `Perform a comprehensive code review on the active workspace. Run 'git_diff', 'secret_scan', and 'code_lint' to audit changes and code quality. Provide clear findings and fixes.${rest ? ` Additional instructions: ${rest}` : ''}`;
      } else if (cmd === '/plan') {
        aMode = 'ARCHITECT';
        effectivePrompt = `Architect and formulate a step-by-step implementation plan for: ${rest || 'the current feature/task'}. Inspect code with repomap, symbol_search, and read_file. Record steps with todo_write. Do not execute file edits yet.`;
      } else if (cmd === '/doctor') {
        effectivePrompt = `Run diagnostic self-tests using the 'doctor' tool and 'system_info'. Check PowerShell, Node, Git, memory, and repository health.`;
      } else if (cmd === '/skill') {
        const skillId = parts[1];
        const skillArgs = parts.slice(2).join(' ');
        effectivePrompt = `Call 'skill_execute' for skillId '${skillId}'. Apply its full methodology to accomplish: ${skillArgs || 'the requested task'}.`;
      } else if (cmd === '/research') {
        aMode = 'RESEARCHER';
        effectivePrompt = `Research technical documentation, official libraries, and best practices for: ${rest}. Synthesize findings with citations and code examples.`;
      } else if (cmd === '/help') {
        effectivePrompt = `Provide a concise, helpful summary of Windows Harness capabilities, slash commands (/test, /review, /plan, /doctor, /skill, /research), personas, and the Skills Library.`;
      }
    }

    const provider = pConfig.id === 'harness' ? new HarnessKeylessProvider() : getProviderInstance(pConfig.type);

    const systemPrompt = this.generateSystemPrompt(workspaceRoot, aMode, pMode);
    const tools = this.toolRegistry.getToolSchemas(aMode);

    // Build a name -> parameters lookup so we can hint required fields when the
    // agent sends empty arguments (ported from upstream ToolFailurePolicy).
    const toolSchemaMap = new Map();
    for (const t of tools || []) {
      if (t && t.name) toolSchemaMap.set(t.name, t.parameters || null);
    }

    const workingMessages = [...history];
    if (effectivePrompt) {
      const lastMsg = workingMessages[workingMessages.length - 1];
      if (!lastMsg || lastMsg.role !== 'user' || lastMsg.content !== effectivePrompt) {
        workingMessages.push({ role: 'user', content: effectivePrompt });
      }
    }

    // Tiered Sieve Memory: losslessly archive the conversation, then build a
    // bounded resident view, auto-compacting the oldest segments when the soft
    // token threshold is reached. Never loses the full conversation — the cold
    // archive persists it verbatim.
    let tieredMemory = null;
    try {
      tieredMemory = getTieredMemory({
        sessionId,
        dataDir: path.join(getUserDataDir(workspaceRoot || process.cwd()), 'tiered'),
      });
      tieredMemory.ingest(workingMessages);
      const residentStart = await tieredMemory.buildResident(workingMessages);
      if (residentStart.compacted) {
        workingMessages.length = 0;
        workingMessages.push(...residentStart.messages);
        this.emit('context_compacted', {
          sessionId,
          compaction: residentStart.compaction,
          utilization: tieredMemory.utilization(workingMessages),
        });
      }
    } catch (tieredErr) {
      // Tiered memory must never break the agent loop; degrade gracefully.
      tieredMemory = null;
    }

    let iterations = 0;
    const maxIterations = 25;
    let totalOutputTokens = 0;
    const startTime = Date.now();
    const errorHistory = [];

    try {
      while (iterations < maxIterations && !runState.isCancelled) {
        // Drain any user messages injected before this LLM turn
        if (runState.pendingInjections && runState.pendingInjections.length > 0) {
          while (runState.pendingInjections.length > 0) {
            const injected = runState.pendingInjections.shift();
            workingMessages.push({ role: 'user', content: injected });
          }
        }

        iterations++;
        this.emit('iteration_start', { sessionId, iteration: iterations });

        // Auto-compact on the fly if the growing resident view (tool results
        // accumulate turn-over-turn) re-crosses the soft threshold.
        if (tieredMemory && !runState.isCancelled) {
          try {
            const residentMid = await tieredMemory.buildResident(workingMessages);
            if (residentMid.compacted) {
              workingMessages.length = 0;
              workingMessages.push(...residentMid.messages);
              this.emit('context_compacted', {
                sessionId,
                compaction: residentMid.compaction,
                utilization: tieredMemory.utilization(workingMessages),
              });
            }
          } catch (tieredMidErr) {
            // ignore — streaming must proceed regardless
          }
        }

        let currentAssistantText = '';
        let currentThinkingText = '';
        const currentToolCalls = [];

        await provider.streamChat(
          {
            config: pConfig,
            systemPrompt,
            messages: workingMessages,
            tools,
            options: { model },
          },
          event => {
            if (runState.isCancelled) return;

            if (event.type === 'text') {
              currentAssistantText += event.delta;
              this.emit('text_delta', { sessionId, delta: event.delta });
            } else if (event.type === 'thinking') {
              currentThinkingText += event.delta;
              this.emit('thinking_delta', { sessionId, delta: event.delta });
            } else if (event.type === 'tool_call') {
              currentToolCalls.push(event.call);
              this.emit('tool_call_staged', { sessionId, call: event.call });
            } else if (event.type === 'usage') {
              if (event.outputTokens) totalOutputTokens += event.outputTokens;
            }
          },
        );

        if (runState.isCancelled) break;

        let sanitizedContent = currentAssistantText || '';
        let finalThinking = currentThinkingText || '';
        const thinkMatch = sanitizedContent.match(/<think>([\s\S]*?)<\/think>/i);
        if (thinkMatch) {
          finalThinking = (finalThinking ? finalThinking + '\n' : '') + thinkMatch[1].trim();
          sanitizedContent = sanitizedContent.replace(/<think>[\s\S]*?<\/think>/gi, '').trim();
        }

        // Unpack any JSON envelopes, AndroidHarness RichResponse blocks, or accidental raw JSON into clean text
        sanitizedContent = unwrapJsonToText(sanitizedContent);

        // Commit assistant message
        const assistantMsg = {
          role: 'assistant',
          content: sanitizedContent,
          thinking: finalThinking.trim() || undefined,
          toolCalls: currentToolCalls.length > 0 ? currentToolCalls : undefined,
        };
        workingMessages.push(assistantMsg);
        this.emit('assistant_turn_committed', { sessionId, message: assistantMsg });

        // If no tool calls, check if user injected a message to continue, else turn complete
        if (currentToolCalls.length === 0) {
          if (runState.pendingInjections && runState.pendingInjections.length > 0) {
            continue;
          }
          break;
        }

        // Execute tool calls
        for (const call of currentToolCalls) {
          if (runState.isCancelled) break;

          this.emit('tool_started', { sessionId, call });

          // Permission gating
          const isRisky =
            call.name === 'shell' ||
            call.name === 'shell_background' ||
            call.name === 'delete_file' ||
            call.name === 'git_commit';
          const needsApproval = pMode === 'CONFIRM_ALL' || (pMode === 'CONFIRM_RISKY' && isRisky);

          if (needsApproval && onApprovalNeeded) {
            this.emit('approval_needed', {
              sessionId,
              callId: call.id,
              toolName: call.name,
              arguments: call.arguments,
            });
            const approved = await new Promise(resolve => {
              runState.pendingApproval = { resolve };
            });
            runState.pendingApproval = null;

            if (!approved) {
              const deniedResult = { error: `Tool call ${call.name} was denied by the user.` };
              this.emit('tool_finished', { sessionId, callId: call.id, result: deniedResult });
              workingMessages.push({
                role: 'tool',
                toolCallId: call.id,
                toolName: call.name,
                content: JSON.stringify(deniedResult),
              });
              continue;
            }
          }

          // Handle ask_user tool pausing
          if (call.name === 'ask_user' && onQuestionNeeded) {
            this.emit('question_needed', {
              sessionId,
              callId: call.id,
              question: call.arguments.question,
              options: call.arguments.options,
              multiSelect: call.arguments.multiSelect,
            });
            const answer = await new Promise(resolve => {
              runState.pendingQuestion = { resolve };
            });
            runState.pendingQuestion = null;

            const questionResult = { answer: answer || 'User provided no answer.' };
            this.emit('tool_finished', { sessionId, callId: call.id, result: questionResult });
            workingMessages.push({
              role: 'tool',
              toolCallId: call.id,
              toolName: call.name,
              content: JSON.stringify(questionResult),
            });
            continue;
          }

          // Normal Tool execution
          let result;
          try {
            result = await this.toolRegistry.executeTool(call.name, call.arguments, {
              fullAccess: pMode === 'FULL_ACCESS',
            });
          } catch (toolErr) {
            result = { error: toolErr.message };
          }

          this.emit('tool_finished', { sessionId, callId: call.id, result });

          // Ported hint (upstream ToolFailurePolicy): when the tool sends empty
          // arguments but its schema requires fields, prefix guidance to the
          // tool result so the model learns what to supply on the next attempt.
          let toolContent = typeof result === 'string' ? result : JSON.stringify(result);
          const hint = emptyArgumentsHint(call.name, call.arguments, toolSchemaMap.get(call.name));
          if (hint) {
            toolContent = typeof result === 'string' ? `${toolContent}\n\n${hint}` : toolContent;
            if (typeof result !== 'string') {
              toolContent = JSON.stringify({ ...result, agentHint: hint });
            }
          }

          workingMessages.push({
            role: 'tool',
            toolCallId: call.id,
            toolName: call.name,
            content: toolContent,
          });

          // Loop Detection & Self-Correction
          if (result && result.error) {
            const errKey = `${call.name}:${result.error}`;
            errorHistory.push(errKey);
            if (errorHistory.length > 6) errorHistory.shift();

            if (errorHistory.length >= 3 && errorHistory.slice(-3).every(e => e === errKey)) {
              workingMessages.push({
                role: 'user',
                content: `[SYSTEM NOTICE: Self-Correction Directive] Tool '${call.name}' has failed 3 consecutive times with error: "${result.error}". Stop repeating this action. Reflect on why it failed, inspect your assumptions, or use an alternative tool.`,
              });
            }
          }
        }

        // Drain any user messages injected during tool execution before next iteration
        if (runState.pendingInjections && runState.pendingInjections.length > 0) {
          while (runState.pendingInjections.length > 0) {
            const injected = runState.pendingInjections.shift();
            workingMessages.push({ role: 'user', content: injected });
          }
        }
      }

      if (runState.isCancelled) {
        this.emit('cancelled', { sessionId });
        return { success: false, cancelled: true };
      }

      const durationMs = Date.now() - startTime;
      runState.isDone = true;
      checkpointManager.commitTurn();

      // Persist the final conversation into the lossless cold archive.
      if (tieredMemory) {
        try {
          tieredMemory.ingest(workingMessages);
        } catch (tieredPersistErr) {
          // ignore
        }
      }

      this.emit('run_finished', {
        sessionId,
        messages: workingMessages,
        durationMs,
        totalOutputTokens,
        iterations,
      });
      return { success: true, messages: workingMessages };
    } catch (err) {
      runState.isDone = true;
      this.emit('error', { sessionId, message: err.message });
      throw err;
    } finally {
      this.activeRuns.delete(sessionId);
    }
  }

  cancel(sessionId = null) {
    if (sessionId) {
      const run = this.activeRuns.get(sessionId);
      if (run) {
        run.isCancelled = true;
        if (run.pendingApproval) run.pendingApproval.resolve(false);
        if (run.pendingQuestion) run.pendingQuestion.resolve('Cancelled');
        this.activeRuns.delete(sessionId);
        this.emit('cancelled', { sessionId });
      }
    } else {
      for (const [sId, run] of this.activeRuns.entries()) {
        run.isCancelled = true;
        if (run.pendingApproval) run.pendingApproval.resolve(false);
        if (run.pendingQuestion) run.pendingQuestion.resolve('Cancelled');
        this.emit('cancelled', { sessionId: sId });
      }
      this.activeRuns.clear();
    }
  }

  resolveApproval(approved, sessionId = null) {
    if (sessionId) {
      const run = this.activeRuns.get(sessionId);
      if (run?.pendingApproval) run.pendingApproval.resolve(approved);
    } else {
      for (const run of this.activeRuns.values()) {
        if (run?.pendingApproval) {
          run.pendingApproval.resolve(approved);
          break;
        }
      }
    }
  }

  resolveQuestion(answer, sessionId = null) {
    if (sessionId) {
      const run = this.activeRuns.get(sessionId);
      if (run?.pendingQuestion) run.pendingQuestion.resolve(answer);
    } else {
      for (const run of this.activeRuns.values()) {
        if (run?.pendingQuestion) {
          run.pendingQuestion.resolve(answer);
          break;
        }
      }
    }
  }

  injectUserMessage(text, sessionId = null) {
    let run = null;
    if (sessionId) {
      run = this.activeRuns.get(sessionId);
    } else {
      for (const r of this.activeRuns.values()) {
        if (!r.isDone && !r.isCancelled) {
          run = r;
          break;
        }
      }
    }
    if (!run || run.isDone || run.isCancelled) return false;
    run.pendingInjections = run.pendingInjections || [];
    run.pendingInjections.push(text);
    this.emit('message_injected', { text, sessionId: run.sessionId });
    return true;
  }
}

/**
 * Robust JSON-to-Text Unwrapper
 * Converts any accidental JSON envelopes, AndroidHarness RichResponse cards,
 * or raw JSON dictionaries into human-readable, conversational Markdown text.
 */
export function unwrapJsonToText(text) {
  if (!text || typeof text !== 'string') return text || '';
  let trimmed = text.trim();

  // 1. Convert any embedded ```harness-ui ... ``` or ```json ... ``` blocks if they contain JSON cards
  trimmed = trimmed.replace(/```(?:harness-ui|json)?\s*(\{[\s\S]*?\})\s*```/g, (match, jsonStr) => {
    try {
      const parsed = JSON.parse(jsonStr);
      if (typeof parsed === 'object' && parsed !== null) {
        return formatJsonObjectToText(parsed);
      }
    } catch (e) {}
    return match;
  });

  // 2. Check if the entire response is a JSON dictionary or array
  let candidate = trimmed;
  if (candidate.startsWith('```') && candidate.endsWith('```')) {
    candidate = candidate
      .replace(/^```[a-z0-9_-]*\s*/i, '')
      .replace(/\s*```$/, '')
      .trim();
  }

  if (
    (candidate.startsWith('{') && candidate.endsWith('}')) ||
    (candidate.startsWith('[') && candidate.endsWith(']'))
  ) {
    try {
      const parsed = JSON.parse(candidate);
      if (typeof parsed === 'object' && parsed !== null) {
        return formatJsonObjectToText(parsed);
      }
    } catch (e) {
      // Not valid JSON, keep as text
    }
  }

  return trimmed;
}

/**
 * Ported from upstream (AndroidHarness) ToolFailurePolicy:
 * A model that keeps sending `{}` to a tool with required parameters repeats its
 * own mistake. Returns a short hint naming the required fields, or null when the
 * arguments are populated / the tool has no required fields. Never blocks the
 * tool call itself.
 */
export function emptyArgumentsHint(toolName, argumentsJson, schema) {
  let args;
  try {
    args = typeof argumentsJson === 'object' && argumentsJson !== null ? argumentsJson : JSON.parse(argumentsJson || '{}');
  } catch (e) {
    args = {};
  }
  const empty = !args || typeof args !== 'object' || Object.keys(args).length === 0;
  if (!empty) return null;

  const parameters = schema && typeof schema === 'object' ? schema : null;
  const required = Array.isArray(parameters && parameters.required) ? parameters.required : [];
  const cleanRequired = required.filter(r => typeof r === 'string' && r.trim());
  if (cleanRequired.length === 0) return null;

  const example = cleanRequired[0];
  return (
    `${toolName} received empty arguments ({}). ` +
    `Put the values inside the call's arguments object, for example {"${example}": ...}. ` +
    `Required: ${cleanRequired.join(', ')}.`
  );
}

export function formatJsonObjectToText(obj) {
  if (!obj || typeof obj !== 'object') return String(obj || '');

  // 1. Common conversational keys
  if (typeof obj.message === 'string' && obj.message.trim()) return obj.message.trim();
  if (typeof obj.content === 'string' && obj.content.trim()) return obj.content.trim();
  if (typeof obj.response === 'string' && obj.response.trim()) return obj.response.trim();
  if (typeof obj.text === 'string' && obj.text.trim()) return obj.text.trim();
  if (typeof obj.answer === 'string' && obj.answer.trim()) return obj.answer.trim();
  if (typeof obj.output === 'string' && obj.output.trim()) return obj.output.trim();
  if (typeof obj.result === 'string' && obj.result.trim()) return obj.result.trim();

  // 2. AndroidHarness RichResponse specs
  if (obj.type === 'card') {
    const title = obj.title ? `### ${obj.title}\n\n` : '';
    const body = obj.content || obj.text || obj.description || '';
    return `${title}${body}`.trim();
  }
  if (obj.type === 'callout') {
    const title = obj.title ? `**${obj.title}**: ` : '';
    const body = obj.text || obj.content || '';
    return `> ${title}${body}`.trim();
  }
  if (obj.type === 'steps' && Array.isArray(obj.steps)) {
    return obj.steps
      .map((s, idx) => `${idx + 1}. ${typeof s === 'string' ? s : s.title || s.step || JSON.stringify(s)}`)
      .join('\n');
  }
  if (obj.type === 'metrics' && Array.isArray(obj.items)) {
    return obj.items.map(m => `- **${m.label || m.name || 'Metric'}**: ${m.value}`).join('\n');
  }

  // 3. Array of objects or strings
  if (Array.isArray(obj)) {
    return obj
      .map((item, idx) => {
        if (typeof item === 'string') return `- ${item}`;
        if (typeof item === 'object' && item !== null) return formatJsonObjectToText(item);
        return `- ${item}`;
      })
      .join('\n');
  }

  // 4. Multi-key dictionary: convert to clean, readable Markdown
  const lines = [];
  for (const [key, value] of Object.entries(obj)) {
    if (key === 'type' && typeof value === 'string') continue;
    const formattedKey = key
      .replace(/([A-Z])/g, ' $1')
      .replace(/[_-]/g, ' ')
      .replace(/^./, str => str.toUpperCase())
      .trim();

    if (typeof value === 'string' || typeof value === 'number' || typeof value === 'boolean') {
      lines.push(`**${formattedKey}**: ${value}`);
    } else if (Array.isArray(value)) {
      lines.push(`**${formattedKey}**:`);
      value.forEach(item => {
        lines.push(`- ${typeof item === 'object' ? JSON.stringify(item) : item}`);
      });
    } else if (typeof value === 'object' && value !== null) {
      lines.push(`**${formattedKey}**:\n${formatJsonObjectToText(value)}`);
    }
  }

  return lines.length > 0 ? lines.join('\n\n') : '';
}
