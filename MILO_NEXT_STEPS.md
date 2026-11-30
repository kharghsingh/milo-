# MILO Next Steps

1. **Configure Runtime AI Secrets & Verify Providers:** Ensure `GEMINI_API_KEY` (and optional free-tier keys `GROQ_API_KEY`, `OPENROUTER_API_KEY`, `CEREBRAS_API_KEY`, `HUGGINGFACE_API_KEY`) are set in Secrets, then run **Control Center > AI Providers & Privacy > Verify Configured Providers**.
2. **Test Live "Hey MILO" & Browser Control:** Open the main screen, click the Voice Conversation waveform icon (`AudioLines`) to grant microphone permission and test `"Hey MILO"`, or ask MILO to open `https://example.com` and click **Allow** on the inline permission card.
3. **Google Workspace OAuth:** Provision Google Workspace OAuth scopes (`gmail.readonly`, `calendar.readonly`, `drive.readonly`) via `set_up_oauth` when ready to connect live Gmail, Calendar, and Drive accounts.
4. **Native Companion for OS Background Wake-Word (Optional):** Package MILO in Electron/Tauri with local wake-word audio capture if always-on background OS listening while minimized is desired.
