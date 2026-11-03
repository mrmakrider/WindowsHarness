/**
 * Provider adapter interface. Every adapter exposes the same surface so the
 * rest of ChatBridge is provider-agnostic — switching between Claude,
 * ChatGPT, or a mock is a config change, not a code change.
 */
export class BaseProvider {
  constructor(profile) {
    this.profile = profile;
  }

  /** Provider key, e.g. "claude", "chatgpt", "mock". */
  static key = "base";

  /** Send a prompt; returns { content } as a plain-string reply. */
  async send(_prompt) {
    throw new Error("Not implemented");
  }

  /** Optionally make sure a session is usable. */
  async healthCheck() {
    return { ok: true };
  }

  async dispose() {}
}
