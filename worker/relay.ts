import { DurableObject } from "cloudflare:workers";

/**
 * Makes the Gemini call from a fixed region. A Worker runs in the data center nearest the caller, and from
 * Vietnam that is often Hong Kong, where Google refuses Gemini ("User location is not supported").
 * It keeps nothing: the key and the text only pass through.
 */
export class GeminiRelay extends DurableObject {
  async call(url: string, key: string, body: string, timeout = 20000): Promise<{ status: number; text: string }> {
    try {
      const res = await fetch(url, { method: "POST", headers: { "content-type": "application/json", "x-goog-api-key": key }, body, signal: AbortSignal.timeout(timeout) });
      return { status: res.status, text: await res.text() };
    } catch {
      return { status: 504, text: "" }; // too slow or cut off: the caller tries another model
    }
  }
}
