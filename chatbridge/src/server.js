import express from "express";
import { chatbridgeRouter } from "./harness-router.js";

/**
 * Start the ChatBridge dashboard on localhost.
 * The dashboard is where the "Internal ⇄ Interactive" activation toggle lives.
 *
 * Now uses Express (same as the main harness server) instead of a separate
 * native http implementation. All route logic lives in chatbridgeRouter()
 * and is shared between the standalone dashboard and the /chatbridge mount.
 */
export async function startServer({ port = 4173, dataDir, workspace, passphrase } = {}) {
  if (!passphrase) throw new Error("passphrase required for dashboard");

  const app = express();

  // Mount the shared ChatBridge router (serves dashboard, bridge.js, and /api/*)
  app.use(
    chatbridgeRouter({
      dataDir,
      workspace,
      passphrase,
    }),
  );

  await new Promise((resolve) => app.listen(port, "127.0.0.1", resolve));
  console.log(`\n  ChatBridge dashboard → http://127.0.0.1:${port}`);
  console.log(`  workspace: ${workspace}`);
  console.log("  Press Ctrl+C to stop.\n");

  const shutdown = () => app.close(() => process.exit(0));
  process.on("SIGINT", shutdown);
  process.on("SIGTERM", shutdown);

  return app;
}
