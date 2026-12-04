# dbNexus MCP Server

TypeScript + Express Model Context Protocol (MCP) server built with `@modelcontextprotocol/sdk` and `zod` for **dbNexus** diagrams, supporting both **Remote Streamable HTTP (OAuth 2.1)** and **stdio** transports.

## Features
- **Dual Transport (`src/index.ts`)**:
  - **HTTP (`--http` / `MCP_TRANSPORT=http`)**: Express server (`StreamableHTTPServerTransport`) exposing `POST /mcp`, `GET /health`, `GET /.well-known/oauth-protected-resource/mcp`, and `GET /.well-known/oauth-authorization-server`.
  - **stdio (default)**: `StdioServerTransport` for local IDE/CLI clients.
- **OAuth 2.1 + Manual Token Authentication**:
  - **OAuth 2.1 RS256 JWT**: Verifies Bearer JWTs against the Node.js backend's `/.well-known/jwks.json` and calls `/api/mcp/diagrams*` using `X-Internal-MCP-Key` (`INTERNAL_SECRET`) + `X-DbNexus-User`.
  - **Manual Token (`mcp_...` / `dbn_...`)**: Supports `authorize` (`/login?connection=mcp` → `/get-oauth`) and `set_auth_token` (stored in `~/.dbnexus/mcp-token.json`), calling `/public/v1/diagrams*`.
- **Scopes**: `diagram:list`, `diagram:read`, `diagram:create`, `diagram:update`, `diagram:delete`.
- **Tools Exposed**:
  - `authorize` — Opens or returns the `/login?connection=mcp` URL (auto-detects AI client).
  - `set_auth_token` — Verifies and saves an `mcp_...` or `dbn_...` token locally.
  - `logout` — Clears the locally saved token.
  - `list_diagrams` — Lists diagrams owned by the authenticated user.
  - `get_diagram` — Fetches a single diagram (DBML + layout) by ID.
  - `create_diagram` — Creates a diagram from `diagramDbml` and/or `layout` (including `tableGroup` and `diagramNotes`).
  - `update_diagram` — Updates an existing diagram's name, DBML, and/or layout.
  - `delete_diagram` — Deletes a diagram by ID.

## Folder Structure
```text
src/
├── app.ts                              # Express app (CORS, JSON parser, routes, error handlers)
├── index.ts                            # Entrypoint (HTTP Express server or stdio transport)
├── config/
│   └── env.config.ts                   # Loads ../.env and .env
├── constants/
│   ├── apiPaths.ts                     # MCP_ENDPOINT route constants
│   └── mcp.constants.ts                # Supported scopes & known client names
├── controllers/
│   ├── mcp.controller.ts               # POST /mcp & GET /mcp handlers
│   └── oauthDiscovery.controller.ts    # /health & .well-known metadata handlers
├── middlewares/
│   └── mcpAuth.middleware.ts           # Bearer JWT / token verification + 401 challenge
├── routes/
│   └── mcp.routes.ts                   # Express router
└── services/
    ├── auth.service.ts                 # JWKS verification, login URL, token storage
    ├── dbNexusApi.service.ts           # HTTP client for Node.js backend APIs
    ├── mcpServer.service.ts            # McpServer factory
    └── mcpTools.service.ts             # Zod tool registration & handlers
```

## Setup & Environment

```bash
cd SchemaFlow-Backend/mcp-server
npm install
cp .env.example .env
```

Update `.env` (must share the same `INTERNAL_SECRET` as `SchemaFlow-Backend/.env`):
```env
PORT=4000
FRONTEND_PORT=4210
MCP_PORT=4100
MCP_TRANSPORT=http
BACKEND_URL=http://localhost:4000
FRONTEND_URL=http://localhost:4210
INTERNAL_SECRET=dbnexus-mcp-internal-secret
DBNEXUS_AUTO_OPEN_BROWSER=true
```

## Build, Test & Run

```bash
npm run build        # Compile TypeScript -> dist/
npm test             # Build and run unit tests (node --test tests/*.test.js)
npm run start:http   # Build and start Express HTTP server on MCP_PORT (/mcp)
npm start            # Build and start in stdio mode (or HTTP if MCP_TRANSPORT=http)
```

## Client Configuration (`mcp.json`)

### Remote / Local HTTP Mode (Recommended)
```json
{
  "servers": {
    "dbnexus-mcp": {
      "type": "http",
      "url": "https://<your-mcp-domain>/mcp"
    }
  }
}
```
*(For local testing: `"url": "http://localhost:4100/mcp"`.)*

### Local `stdio` Mode
```json
{
  "servers": {
    "dbnexus": {
      "type": "stdio",
      "command": "node",
      "args": [
        "/path/to/SchemaFlow-Backend/mcp-server/dist/index.js"
      ],
      "env": {
        "BACKEND_URL": "http://localhost:4000",
        "FRONTEND_URL": "http://localhost:4210"
      }
    }
  }
}
```
