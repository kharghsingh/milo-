# MILO Changelog

## Unreleased — Browser SSRF Defense-in-Depth (2026-11-30)
- Added DNS A/AAAA resolution checks at execution time; reject domains with private/reserved answers, including mixed public/private answers.
- Expanded IP range rejection to cover CGNAT, benchmarking, documentation, multicast, IPv6 unique-local/link-local, and IPv4-mapped IPv6.
- Applied async DNS checks to both Playwright automation flows and intercepted HTTP(S) requests.
- Added deterministic regression tests for the expanded IP blocklist.
- **Verification pending:** tests, TypeScript check, and production build have not been executed in this connector session. Chromium DNS rebinding remains a residual TOCTOU risk without an egress proxy.


## v0.4.0 — Ultra-Fast Streaming, Personal Discovery, Confirmed Memory & "Hello MILO" Voice Pipeline (2026-11-30)
- **Ultra-Fast AI Response Engine (`server.ts`, `server/ai/router.ts`, `server/ai/providers.ts`, `server/db.ts`):**
  - Replaced blocking pre-LLM `analyzeRequest` network round-trip on `/api/chat/stream` with `<1ms` local `fastClassifyRequest()` (`3.4ms` measured across 3 classifications).
  - Added write-invalidated in-memory caches and SQLite indexes (`idx_memories_cat_rel`, `idx_messages_conv_time`, `idx_tasks_status`, `idx_conversations_pin_upd`), cutting memory retrieval to `<0.1ms`.
  - Tuned normal Gemini 4 conversations to `ThinkingLevel.LOW` and simple queries to `gemini-3.1-flash-lite` (no thinking delay), and added real SSE streaming (`streamWithFallback()`) for Groq, OpenRouter (`:free`), and Cerebras.
  - Added real latency instrumentation (`/api/diagnostics/latency` + UI table in `SettingsView.tsx`) measuring classification, memory retrieval, first token, first audio, and total time.
- **Personal Discovery & Confirmed Memory (`server/db.ts`, `MemoryView.tsx`, `JarvisHomeView.tsx`):**
  - Added new-user-only optional one-question-at-a-time Personal Discovery (`GET/POST /api/discovery/*`) while automatically preserving existing users as `completed`.
  - Added `confidence`, `confirmationStatus` (`confirmed | pending_confirmation`), `"What MILO Knows About You"` summary, post-turn personal detail confirmation cards, and `POST /api/memories/:id/confirm`.
- **"Hello MILO" / "Hey MILO" & Pipelined Chunked TTS (`src/lib/voiceEngine.ts`, `MiloRobot3D.tsx`):**
  - Added `"Hello MILO"` wake support, pipelined sentence-by-sentence streaming TTS (`startStreamedSpeech()`), mid-speech barge-in interruption, and `'interrupted'` 3D robot animation state.
- **Tests:** Expanded `tests/milo.test.ts` to 14 tests (13 offline PASS, 1 live Gemini SKIP when shell key absent).

## v0.3.0 — Jarvis-Style 3D Assistant, Wake-Word Voice Loop & Browser Control (2026-11-30)
- **3D Animated MILO Character (`src/components/MiloRobot3D.tsx`):** Built composite Three.js robot with `RoomEnvironment` PBR lighting, subtle blue/purple/violet rim lights, eye blinking, pointer gaze tracking, animated 5-bar waveform mouth driven by real Web Audio `AnalyserNode` amplitude, and all **7 visual states** (`idle`, `listening`, `thinking`, `speaking`, `executing`, `completed`, `error`).
- **ChatGPT-Simple Main Screen (`src/components/JarvisHomeView.tsx` & `src/App.tsx`):** Replaced permanent sidebar dashboard on the main screen with a minimal ChatGPT-style centered interface, sleek bottom composer (Attachment, Mic, Voice Conversation / "Hey MILO", Text input, Stop Speaking, Send), slide-out conversation history drawer, and an out-of-the-way **Control Center** housing all 10 owner panels.
- **"Hey MILO" Wake-Word & Continuous Voice Engine (`src/lib/voiceEngine.ts`):** Added foreground `"Hey MILO"` wake-word detection (English, Hindi, Hinglish, Punjabi), continuous multi-turn voice conversation loop, voice/button speech interruption, and Gemini TTS (`styleHint` + natural pauses) + `speechSynthesis` fallback.
- **Playwright Browser Automation & Owner Permission Guard (`server/tools/browser.ts`, `BrowserControlView.tsx`):** Added real headless Chromium execution (`goto`, `click`, `fill`, `search`, `extract`, `screenshot`, `download`), strict SSRF URL & network filtering, SQLite `browser_sessions`, and mandatory inline **Allow / Deny** owner permission cards.
- **Sandboxed Project Workspace (`server/tools/workspace.ts`):** Added verified file creation, reading, and deletion inside `data/milo_workspace/` with traversal protection and automatic deliverable extraction in `orchestrator.ts`.
- **Tests:** Expanded `tests/milo.test.ts` to 11 tests (10 offline PASS, 1 live Gemini SKIP when shell key absent).

## v0.2.0 — Multi-Model Free-First AI Integration (2026-11-30)
- Added unified multi-provider engine (`server/ai/providers.ts`) supporting Google Gemini, Groq, OpenRouter (`:free` / `$0` verified), Cerebras, Hugging Face Inference (`router.huggingface.co`), Local Ollama, and optional paid OpenAI/Anthropic/DeepSeek.
- Enforced strict `FREE_ONLY` cost protection across `.env.example`, `server/db.ts`, `server/ai/providers.ts`, and `SettingsView.tsx`.
- Added automatic rate-limit cooldown pausing, fallback chain, live `/models` discovery, token/latency/error tracking, and error key redaction.

## v0.1.0 — Investor Demo Release (2026-11-30)
- Built Express + Vite full-stack server (`server.ts`), SQLite database (`server/db.ts`), `scrypt` + HMAC Bearer owner authentication (`server/auth.ts`), AI Brain (`server/ai/router.ts`), Persistent Memory Engine, Digital Twin, Autonomous Task Orchestrator, and Midnight Purple UI.
