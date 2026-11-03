import { BaseProvider } from "./base.js";

/**
 * Mock provider — deterministic, offline, useful for demos and tests.
 * It "replies" by acknowledging the resume context, so you can exercise the
 * full continuity flow without burning real account limits.
 */
export class MockProvider extends BaseProvider {
  static key = "mock";

  async send(prompt) {
    const continued = prompt.includes("CONTINUING A PREVIOUS CONVERSATION");
    const reply = continued
      ? "[mock:continuity] Acknowledged restored conversation. I'll continue seamlessly.\n  (Recent verbatim turns + summary received.)"
      : "[mock] Hello from ChatBridge. (No prior context supplied.)";
    return { content: reply };
  }
}
