import { GoogleGenAI } from '@google/genai';
import type { CitationItem } from '../types.ts';

let cachedClient: GoogleGenAI | null = null;

export function getGeminiClient(): GoogleGenAI | null {
  const apiKey = process.env.GEMINI_API_KEY?.trim();
  if (!apiKey || apiKey === 'MY_GEMINI_API_KEY') {
    return null;
  }
  if (!cachedClient) {
    cachedClient = new GoogleGenAI({
      apiKey,
      httpOptions: {
        headers: {
          'User-Agent': 'aistudio-build',
        },
      },
    });
  }
  return cachedClient;
}

export function extractGroundingCitations(response: unknown): CitationItem[] {
  const resp = response as {
    candidates?: Array<{
      groundingMetadata?: {
        groundingChunks?: Array<{
          web?: { uri?: string; title?: string };
        }>;
      };
    }>;
  };
  const chunks = resp?.candidates?.[0]?.groundingMetadata?.groundingChunks;
  if (!Array.isArray(chunks)) return [];
  const seen = new Set<string>();
  const citations: CitationItem[] = [];
  for (const ch of chunks) {
    const uri = ch?.web?.uri?.trim();
    if (!uri || seen.has(uri)) continue;
    seen.add(uri);
    citations.push({
      title: ch.web?.title?.trim() || new URL(uri).hostname,
      url: uri,
    });
  }
  return citations;
}

export function formatGeminiError(err: unknown): string {
  const msg = err instanceof Error ? err.message : String(err);
  if (msg.includes('API_KEY_INVALID') || msg.includes('PERMISSION_DENIED')) {
    return 'Gemini API key is invalid or unauthorized. Please check Settings > Secrets.';
  }
  if (msg.includes('RESOURCE_EXHAUSTED') || msg.includes('429')) {
    return 'Gemini rate limit or quota exceeded. Retrying or falling back to a lighter tier may help.';
  }
  return msg || 'AI provider error';
}
