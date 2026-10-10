import { ToolCallResult } from "../types";

export interface ToolClient {
  call(action: string, input: Record<string, unknown>): Promise<ToolCallResult>;
}

interface HttpToolClientOptions {
  baseUrl: string;
  timeoutMs: number;
}

/**
 * Calls the external tool gateway over HTTP. A non-2xx response is returned to
 * the caller as a ToolCallResult (so the runtime can decide what to do with it);
 * transport-level problems (timeouts, resets) are thrown.
 */
export class HttpToolClient implements ToolClient {
  constructor(private options: HttpToolClientOptions) {}

  async call(action: string, input: Record<string, unknown>): Promise<ToolCallResult> {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), this.options.timeoutMs);

    try {
      const res = await fetch(`${this.options.baseUrl}/invoke`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ action, input }),
        signal: controller.signal,
      });

      const body = await res.json().catch(() => null);
      return { statusCode: res.status, body };
    } finally {
      clearTimeout(timer);
    }
  }
}
