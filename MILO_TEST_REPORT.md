# MILO Test Report

**Test Runner:** `npm test` (`tsx tests/milo.test.ts`) + `npm run lint` (`tsc --noEmit`) + `npm run build` (`vite build`) + `npx eslint firestore.rules`

| Test Case | Expected Result | Actual Result | Status |
| --- | --- | --- | --- |
| Auth: HMAC Bearer Token Verification | Valid token accepted; tampered token fails | Valid accepted, tampered rejected | PASS |
| Memory: Save, Deduplicate, Conflict Check & Forget | Duplicate reinforces; negation flags conflict; delete removes | Saved, deduplicated, retrieved, cleaned up | PASS |
| Agents: Task Creation & Approval Gate | Sensitive task starts Pending and supports Waiting for Approval | Verified Pending -> Waiting for Approval | PASS |
| Digital Twin: System Prompt Injection | System prompt includes owner Twin & honesty constraints | Assembled 2524-char prompt with Twin context | PASS |
| AI Router: Complexity & Mode Selection | Fast -> `gemini-3.1-flash-lite`; Research -> `gemini-4-hydrogen` | Matched expected routing rules | PASS |
| Providers: Multi-Provider Registry & Honest Availability | Includes Gemini, Groq, OpenRouter, Cerebras, Hugging Face, Ollama, OpenAI, Anthropic, DeepSeek without fabricating availability | Accurately reported all 9 providers | PASS |
| Cost Protection: `FREE_ONLY` Blocks Paid Providers | `FREE_ONLY` defaults true and blocks OpenAI routing & invocation | OpenAI strictly excluded from candidate routing and blocked on invocation | PASS |
| Fallback & Rate-Limit: Pause Cooldown & Missing Key Safety | `pauseProvider` marks paused; missing keys return `unavailable` cleanly; `executeWithFallback` explains cleanly | Groq pause verified; Hugging Face `unavailable`; fallback guard verified | PASS |
| Browser Control: SSRF Guard, Chromium Discovery & Allow/Deny Gate | Blocks `localhost`/`127.0.0.1`/`169.254.169.254`/`file://`; detects Playwright Chromium; transitions `waiting_approval` -> `denied` | Blocked 4/4 unsafe URLs; Chromium `available=true`; Permission gate verified | PASS |
| Workspace Files: Sandboxed Write, Read-Back Verify & Traversal Block | Writes verified file inside `data/milo_workspace` and blocks `../` escape | Verified write/read/delete (26 bytes) & blocked traversal | PASS |
| Performance: Zero-Round-Trip Fast Classification (<20ms) | Classifies QA/Hinglish/Memory without LLM round-trip or multi-model council | 3 classifications in <10ms (`needsCouncil=false`) | PASS |
| Memory: Pending Confirmation Isolation & Cached Retrieval (<5ms) | `pending_confirmation` hidden until confirmed; cached retrieval <5ms | Gate verified; cached retrieval 0.139ms | PASS |
| Discovery & Adaptation: Voice Mode & One-Question-At-A-Time Prompt | Preserves existing discovery status & injects voice/discovery rules | Transitions verified & restored cleanly | PASS |
| Voice Activation: Hello/Hey/MILO Wake Triggers & Stop Exclusion | Recognizes `Hello MILO`, `Hey MILO`, `MILO, ...`, Hindi triggers while rejecting `stop MILO` | All wake triggers & stop exclusion verified | PASS |
| Autonomous Loop: 13 Stages, Failure Recovery & Verified CSV Dedupe | Recovers cleanly after first-pass failure, logs all 13 stages, deduplicates CSV on disk | All 13 stages passed in 2 attempts; CSV deduped & verified (103 bytes) | PASS |
| Safety Controls: Scoped Permissions, Emergency Stop & Injection Guard | Grants/revokes expiring scope, cancels pending/running tasks via Emergency Stop, filters prompt injection | Scoped permission revoked, task emergency-stopped, injection neutralized | PASS |
| Traceability Registry: 51 Modules & 30 Roadmap Steps Honesty Check | Enforces 51 modules & 30 steps; marks hardware/desktop/telephony `PLANNED`/`BLOCKED` | Verified 51 modules (36 COMPLETE, 4 PARTIAL, 8 PLANNED, 3 BLOCKED) & 30 steps | PASS |
| AI Brain (Live Gemini Classification Probe) | Live API Hinglish & intent classification | Skipped in CLI shell when `GEMINI_API_KEY` absent | SKIP |
| Firestore Rules Validation (`npx eslint firestore.rules`) | Zero rule lint errors | Passed with zero errors | PASS |
| TypeScript Check (`tsc --noEmit`) | Zero type or missing-import errors | Passed with zero errors | PASS |
| Production Bundle (`vite build`) | Zero bundle errors | Compiled successfully | PASS |

## Development-branch regression coverage (not yet executed)

- Added deterministic tests for private/reserved IPv4, IPv6, IPv4-mapped IPv6, CGNAT, documentation, benchmarking and multicast ranges.
- Added execution-time DNS answer checks to both browser automation paths and every intercepted HTTP(S) request.
- **Status: PENDING** — this connector session can update GitHub source files but cannot run the repository's Node/Bun test environment. Do not treat these new checks as passing until `npm test`, `npm run lint`, and `npm run build` run in AI Studio or a local checkout.
- **Residual risk:** Chromium resolves DNS independently after interception; use an egress proxy/network policy to close DNS-rebinding TOCTOU risk before broad public deployment.
