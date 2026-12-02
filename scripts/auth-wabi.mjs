import fs from 'fs';
import path from 'path';
import { exec } from 'child_process';
import * as oauth from '../server/lib/mcpOAuth.js';

const MCP_CONFIG_PATH = 'C:\\Users\\m.duaibes\\.gemini\\config\\mcp_config.json';
const IDE_MCP_CONFIG_PATH = 'C:\\Users\\m.duaibes\\.gemini\\antigravity-ide\\mcp_config.json';
const SERVER_URL = 'https://app.getwabi.ai/api/v1/mcp';

async function main() {
  console.log('Discovering OAuth endpoints for Wabi...');
  const ctx = await oauth.discover({ fetchFn: fetch, serverUrl: SERVER_URL });
  if (!ctx) {
    throw new Error('Failed to discover OAuth metadata from ' + SERVER_URL);
  }

  const receiver = await oauth.startLoopbackReceiver();
  console.log(`Loopback receiver listening at ${receiver.redirectUri}`);

  const registered = await oauth.registerClient({
    fetchFn: fetch,
    ctx,
    redirectUri: receiver.redirectUri,
  });
  console.log(`Registered OAuth client: ${registered.clientId}`);

  const state = oauth.createState();
  const verifier = oauth.createVerifier();
  const challenge = oauth.codeChallenge(verifier);

  const authUrl = oauth.authorizationUrl(registered, state, challenge, receiver.redirectUri);
  console.log('\nOpening browser to authenticate with Wabi...');
  console.log('If browser does not open automatically, visit:\n', authUrl, '\n');

  exec(`start "" "${authUrl}"`);

  receiver.onCallback(async ({ code, state: cbState, error }) => {
    if (cbState !== state) {
      console.error('State mismatch error.');
      receiver.close();
      process.exit(1);
    }
    if (error || !code) {
      console.error('Authorization failed or denied:', error);
      receiver.close();
      process.exit(1);
    }

    try {
      console.log('Authorization code received! Exchanging for tokens...');
      const tokens = await oauth.exchangeCode({
        fetchFn: fetch,
        ctx: registered,
        code,
        verifier,
      });

      console.log('Tokens successfully obtained!');
      receiver.close();

      // Update Antigravity mcp_config.json files
      for (const targetPath of [MCP_CONFIG_PATH, IDE_MCP_CONFIG_PATH]) {
        if (fs.existsSync(targetPath)) {
          const raw = fs.readFileSync(targetPath, 'utf-8');
          const config = JSON.parse(raw);
          if (!config.mcpServers) config.mcpServers = {};
          config.mcpServers.wabi = {
            url: SERVER_URL,
            headers: {
              Authorization: `Bearer ${tokens.accessToken}`,
            },
          };
          fs.writeFileSync(targetPath, JSON.stringify(config, null, 2), 'utf-8');
          console.log(`Updated Antigravity config at ${targetPath}`);
        }
      }

      console.log('\nSUCCESS: Wabi is now authenticated and configured in Antigravity!');
      process.exit(0);
    } catch (err) {
      console.error('Failed to exchange token:', err);
      receiver.close();
      process.exit(1);
    }
  });
}

main().catch(err => {
  console.error('Error:', err);
  process.exit(1);
});
