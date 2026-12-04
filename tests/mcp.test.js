import test from 'node:test';
import assert from 'node:assert/strict';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { InMemoryTransport } from '@modelcontextprotocol/sdk/inMemory.js';
import { createDbNexusMcpServer } from '../dist/services/mcpServer.service.js';
import { buildLoginUrl } from '../dist/services/auth.service.js';

async function createConnectedClient(clientInfo = { name: 'antigravity', version: '1.0.0' }) {
  const { server } = createDbNexusMcpServer();
  const [clientTransport, serverTransport] = InMemoryTransport.createLinkedPair();
  const client = new Client(clientInfo);
  await Promise.all([server.connect(serverTransport), client.connect(clientTransport)]);
  return { client, server };
}

test('initialize captures clientInfo.name and returns capabilities', async () => {
  const { client, server } = await createConnectedClient({ name: 'antigravity', version: '1.0.0' });
  const serverInfo = client.getServerVersion();
  const caps = client.getServerCapabilities();

  assert.equal(serverInfo?.name, 'dbnexus-mcp-server');
  assert.ok(caps?.tools);

  await client.close();
  await server.close();
});

test('tools/list returns all 8 dbNexus MCP tools', async () => {
  const { client, server } = await createConnectedClient();
  const res = await client.listTools();

  const names = res.tools.map((t) => t.name);
  assert.deepEqual(names, [
    'authorize',
    'set_auth_token',
    'logout',
    'list_diagrams',
    'get_diagram',
    'create_diagram',
    'update_diagram',
    'delete_diagram',
  ]);

  await client.close();
  await server.close();
});

test('authorize returns /login?connection=mcp with detected client query param', async () => {
  const { client, server } = await createConnectedClient({ name: 'claude-ai', version: '1.0.0' });
  const res = await client.callTool({
    name: 'authorize',
    arguments: { openBrowser: false },
  });

  const text = res.content[0].text;
  assert.match(text, /\/login\?connection=mcp/);
  assert.match(text, /client=claude-ai/);
  assert.equal(buildLoginUrl('antigravity').includes('/login?connection=mcp&client=antigravity'), true);

  await client.close();
  await server.close();
});
