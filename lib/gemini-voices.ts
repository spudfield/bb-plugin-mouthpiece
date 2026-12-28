// The voices Gemini offers for a key.
import type { Voice } from "../provider.ts"

export const GEMINI_API = "generativelanguage.googleapis.com/v1beta"
export const KEY_REFUSED = "Google didn't accept your Gemini API key. Check it in Mouthpiece's settings."

/** Mouthpiece asks for its status often, and the list is long. */
let kept: { key: string; at: number; voices: Voice[] } | null = null
const KEEP_MS = 60 * 60_000

type Listed = { id: string; display_name?: string; description?: string; accent?: string; language_code?: string }

/** Gemini's own voices, in every language. Rejects when the key can't be used. */
export async function geminiVoices(key: string): Promise<Voice[]> {
  if (kept?.key === key && Date.now() - kept.at < KEEP_MS) return kept.voices
  const listed: Listed[] = []
  for (let page = ""; ;) {
    const query = new URLSearchParams({ type: "prebuilt", page_size: "1000", ...(page && { page_token: page }) })
    const response = await fetch(`https://${GEMINI_API}/voices?${query}`, { headers: { "x-goog-api-key": key }, signal: AbortSignal.timeout(8_000) })
      .catch(() => { throw new Error("Couldn't reach Google. Check your internet connection, then try again.") })
    const body = await response.json().catch(() => ({})) as { voices?: Listed[]; next_page_token?: string; error?: { message?: string } }
    if (!response.ok) throw new Error(response.status === 400 || response.status === 401 || response.status === 403 ? KEY_REFUSED : `Google couldn't list Gemini's voices: ${body.error?.message ?? response.status}`)
    listed.push(...body.voices ?? [])
    page = body.next_page_token ?? ""
    if (!page) break
  }
  const voices = listed.map(({ id, display_name, description, accent, language_code }) => ({
    // Its 30 main voices, such as Puck, are listed as English and have no language in their id. The rest are mostly numbered: "Tutor 7".
    more: !!language_code?.startsWith("en") && id.includes("-"),
    id, name: display_name ?? id, description: description ?? null, accent: accent ?? null, language: language_code?.split("-")[0] ?? null,
  }))
  kept = { key, at: Date.now(), voices }
  return voices
}
