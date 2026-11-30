# MILO System Architecture

## Stack
- **Frontend:** React 19, TypeScript, Tailwind CSS v4, Three.js (WebGL 3D character + `RoomEnvironment`), Web Speech API (`SpeechRecognition`) + Web Audio `AnalyserNode`, Lucide Icons
- **Backend:** Express (`server.ts`) with Vite dev middleware on port 3000
- **Primary Operational Database:** Native Node.js SQLite (`node:sqlite` `DatabaseSync` in WAL mode stored in `data/milo.db`)
- **Cloud Persistence & Auth:** Firebase Authentication + Cloud Firestore (`firebase-applet-config.json`, `firestore.rules`) and Cloud SQL PostgreSQL via Drizzle ORM (`src/db/schema.ts`, `src/db/index.ts`)
- **Google Workspace OAuth:** Client-side OAuth integration for Google Drive, Gmail, and Google Contacts (`src/components/GoogleWorkspacePanel.tsx`)
- **Browser Automation:** `playwright-core` driving headless Chromium with URL validation, execution-time DNS A/AAAA checks, private/reserved IP filtering, prompt-injection sanitization (`sanitizeUntrustedWebText()`), multi-URL bounded research batches, and mandatory owner **Allow / Deny** gating
- **AI SDKs:** `@google/genai` (server-side only) + standardized server-side adapters (`Groq`, `OpenRouter`, `Cerebras`, `Hugging Face`, `Ollama`, optional `OpenAI`/`Anthropic`/`DeepSeek`)

## Directory Layout
- `server.ts` — Express API gateway, zero-blocking SSE chat streaming (`stage`, `token`, `permission`, `metrics`, `memory_proposal`, `done`), duplicate rapid-request guard (`1500ms`), task Pause/Resume & Emergency Stop endpoints, Scoped Permission endpoints, authenticated `/api/workspace/download`, discovery endpoints, memory confirmation, and latency diagnostics
- `server/auth.ts` — Owner claim/login, `scrypt` password hashing, HMAC Bearer verification
- `server/db.ts` — SQLite schema + indexes (`idx_memories_cat_rel`, `idx_messages_conv_time`, `idx_tasks_status`, `idx_conversations_pin_upd`), `scoped_permissions` table, autonomous task execution trace columns, write-invalidated fast cache (`<0.2ms`), `confidence` & `confirmationStatus`, `DiscoveryState`, `emergencyStopAllTasks()`
- `server/tools/browser.ts` — Playwright headless Chromium controller, `validateSafeExternalUrl()` SSRF guard, `sanitizeUntrustedWebText()` prompt-injection filter, `executeMultiUrlResearchBatch()`, `requestBrowserPermission()`, `denyBrowserSession()`, `executeApprovedBrowserSession()`
- `server/tools/workspace.ts` — Sandboxed project file manager under `data/milo_workspace/` with traversal blocking (`resolveSafeWorkspacePath()`) & read-back verification
- `server/ai/gemini.ts` — Shared `GoogleGenAI` client & grounding citation extractor
- `server/ai/providers.ts` — Multi-provider registry, `FREE_ONLY` cost guard, `streamWithFallback()`, rate-limit cooldown pausing, key redaction
- `server/ai/router.ts` — Fast rule classifier (`fastClassifyRequest()`), `ThinkingLevel.LOW` general routing, `gemini-3.1-flash-lite` simple routing, voice-concise & personal discovery prompt builder, non-blocking post-turn `extractPersonalMemoryProposal()`
- `server/agents/orchestrator.ts` — Full **13-stage Autonomous Problem-Solving Loop** (`UNDERSTAND → PLAN → GET_PERMISSION → EXECUTE → OBSERVE → VERIFY → DETECT_PROBLEMS → ANALYZE_ROOT_CAUSE → RECOVER → RETRY → VERIFY_AGAIN → COMPLETE → REPORT`), bounded retry recovery, `validateAndCleanCsv()` deduplication & disk read-back verification, `pauseTaskExecution()` / `resumeTaskExecution()`
- `src/data/miloRegistry.ts` — Honest 51-Module & 30-Step Requirements Traceability Registry (`COMPLETE / PARTIAL / PLANNED / BLOCKED`)
- `src/components/JarvisHomeView.tsx` — Minimal ChatGPT-simple main screen with centered 3D animated robot, new-user Personal Discovery card, inline Memory Confirmation & Allow/Deny Browser cards, pipelined sentence TTS, Pause/Resume wake chip, double-submit guard, and barge-in interruption
- `src/components/MiloRobot3D.tsx` — Three.js 3D animated MILO character across 11 visual states (`idle`, `listening`, `thinking`, `speaking`, `executing`, `waiting_permission`, `problem_detected`, `recovering`, `completed`, `interrupted`, `error`) with real audio-level lip-sync
- `src/components/RoadmapView.tsx` — Searchable/filterable 51-Module & 30-Step Traceability Registry UI
- `src/components/WorkspaceView.tsx` — Autonomous tasks, 13-stage execution trace inspector, Pause/Resume, Emergency Stop, and authenticated CSV/file blob downloads
- `src/components/BrowserControlView.tsx` — Headless Chromium controller, Scoped Task Permissions manager, and sandboxed file download
- `src/components/MemoryView.tsx` — `"What MILO Knows About You"` summary, Confirm/Edit/Forget controls, confidence & dates
- `src/components/SettingsView.tsx` — Wake-word & voice mode controls, memory permission mode, discovery controls, and Performance & Latency Diagnostics table
- `src/lib/voiceEngine.ts` — Foreground `"Hello MILO"`, `"Hey MILO"`, `"MILO, ..."`, and Hindi wake-word listener, Pause/Resume mic controls, continuous conversation loop, barge-in interruption, pipelined sentence-chunked Gemini TTS (`startStreamedSpeech`), and Web Audio amplitude analyzer

## Optional Native OS Background Wake-Word Companion Architecture
Browsers sandbox microphone access to open tabs. For true OS-level always-on `"Hello MILO"` / `"Hey MILO"` when the browser is minimized or closed, or local macOS/Windows GUI mouse/keyboard control:
1. Run a lightweight native menu-bar/tray daemon (e.g., **Tauri + Rust** or **Electron** + **Picovoice Porcupine** / local **openWakeWord** / **whisper.cpp**) listening locally in low-power ring buffer (<2% CPU).
2. On local wake-word trigger, the daemon focuses the MILO web workspace (`APP_URL`) or streams audio over authenticated transport to `/api/voice/transcribe` + `/api/chat/stream`.
3. Zero cloud audio leaves the device until the wake word fires locally.

## Security & Cost-Protection Boundaries
1. All AI provider API keys reside exclusively on the server (`process.env`). Error logs redact Bearer tokens and key prefixes.
2. `FREE_ONLY=true` defaults active across env and owner settings, strictly blocking paid providers/models.
3. Playwright browser control validates URL schemes/hostnames, checks DNS A/AAAA answers at execution time, rejects private/reserved IP ranges and blocks unsafe subrequests via `page.route()`, sanitizes untrusted web text against prompt injection, and requires explicit owner **Allow** confirmation or an active scoped grant. **Residual limitation:** Chromium performs its own DNS resolution after interception; use an egress proxy or network-level private-range deny policy to eliminate DNS-rebinding TOCTOU risk before broad public deployment.
4. Workspace file writes and downloads are strictly sandboxed inside `data/milo_workspace/` (`resolveSafeWorkspacePath`) and verified via disk read-back.
5. Owner session tokens reside in React memory (`Authorization: Bearer`), never in `localStorage`.
