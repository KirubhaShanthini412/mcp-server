# dbNexus MCP, OAuth 2.1 & Public API Flow Documentation

This document details how the **dbNexus MCP Server**, **Node.js Backend (`SchemaFlow-Backend`)**, and **Angular Frontend (`SchemaFlow-FrontEnd`)** start up, authenticate, pass payloads, and handle responses step by step.

---

## 1. Startup & Entrypoints

### 1.1 MCP Server (`SchemaFlow-Backend/mcp-server/src/index.js`)
Configured via `config.transport`:
- **`http` transport** (`startHttpServer`): Starts an HTTP server on `config.port` (`POST /mcp`, `GET /health`, `GET /.well-known/oauth-protected-resource/mcp`, `GET /.well-known/oauth-authorization-server`).
- **`stdio` transport** (`startStdioServer`, default): Reads newline-delimited JSON-RPC 2.0 messages from `stdin` and writes JSON-RPC responses to `stdout`.

### 1.2 Node.js Backend (`SchemaFlow-Backend/src/app.ts`)
Mounts two route modules for MCP & Public APIs:
- `publicApiRoutes` (`src/routes/publicApi.routes.ts`) — Public API v1 (`/public/v1/*`), OpenAPI/Guide config, User API keys (`/api/profile/api-keys*`), and Admin Public APIs config (`/api/admin/api-guide-endpoints*`).
- `mcpOAuthRoutes` (`src/routes/mcpOAuth.routes.ts`) — OAuth 2.1 Discovery, JWKS, Dynamic Client Registration, Authorize, Consent, Token, Revoke, and Internal MCP APIs (`/api/mcp/diagrams*`).

### 1.3 Angular Frontend (`SchemaFlow-FrontEnd/src/app/app.routes.ts`)
- `/login` — Handles standard login and MCP OAuth login (`?connection=mcp&transaction=...` or `?connection=mcp&client=...`).
- `/oauth/consent` (`OauthConsentComponent`) — Displays client info and requested scopes (`diagram:list`, `diagram:read`), and submits Approve / Deny decisions.
- `/get-oauth` (`GetOauthComponent`) — Issues/displays an `mcp_...` token for manual `set_auth_token` / `stdio` usage.

---

## 2. Step-by-Step Flow

### Flow A: OAuth 2.1 SSO Flow (HTTP MCP Clients — ChatGPT, Claude, Cursor)

```mermaid
sequenceDiagram
    participant Client as MCP Client
    participant MCP as MCP Server (:port/mcp)
    participant API as Node.js Backend
    participant UI as Angular Frontend

    Client->>MCP: 1. POST /mcp (no Authorization header)
    MCP-->>Client: 401 Unauthorized + WWW-Authenticate header

    Client->>MCP: 2. GET /.well-known/oauth-protected-resource/mcp
    MCP-->>Client: { resource, authorization_servers, scopes_supported }

    Client->>API: 3. GET /.well-known/oauth-authorization-server & /.well-known/jwks.json
    API-->>Client: OAuth metadata + RSA public keys

    Client->>API: 4. POST /oauth/register { client_name, redirect_uris, ... }
    API-->>Client: 201 { client_id, redirect_uris, ... }

    Client->>API: 5. GET /oauth/authorize?client_id&redirect_uri&code_challenge&...
    API-->>Client: 302 Redirect -> Frontend /login?connection=mcp&transaction=...

    Client->>UI: 6. User signs in -> /oauth/consent?transaction=...
    UI->>API: GET /oauth/consent?transaction=...
    API-->>UI: { transaction, client_id, client_name, scopes }

    UI->>API: 7. POST /oauth/consent { transaction, decision: "approve" }
    API-->>UI: { redirect_to: "<redirect_uri>?code=...&state=..." }

    Client->>API: 8. POST /oauth/token { grant_type: "authorization_code", code, redirect_uri, code_verifier, client_id }
    API-->>Client: { access_token (RS256 JWT), refresh_token, expires_in, scope }

    Client->>MCP: 9. POST /mcp (Authorization: Bearer <RS256 JWT>, JSON-RPC tools/call)
    MCP->>MCP: Verify JWT via JWKS (verifyOAuthJwt)
    MCP->>API: GET/POST/PUT/DELETE /api/mcp/diagrams* (X-Internal-MCP-Key + X-DbNexus-User)
    API-->>MCP: Diagram JSON response
    MCP-->>Client: JSON-RPC tool result
```

#### Detailed Steps (Flow A)
1. **Unauthenticated Probe**: Client sends `POST /mcp` without a Bearer token. MCP server responds with `401` and:
   ```http
   WWW-Authenticate: Bearer resource_metadata="<baseUrl>/.well-known/oauth-protected-resource/mcp"
   ```
2. **Protected Resource Metadata**: Client calls `GET /.well-known/oauth-protected-resource/mcp` on the MCP server and receives:
   ```json
   {
     "resource": "<baseUrl>/mcp",
     "authorization_servers": ["<authServerUrl>"],
     "scopes_supported": ["diagram:list", "diagram:read"],
     "bearer_methods_supported": ["header"]
   }
   ```
3. **Authorization Server Metadata & JWKS**: Client fetches `GET /.well-known/oauth-authorization-server` and `GET /.well-known/jwks.json` from the Node.js backend.
4. **Dynamic Client Registration (DCR)**: Client calls `POST /oauth/register` with `{ client_name, redirect_uris, scope, grant_types, response_types, token_endpoint_auth_method }` and receives `201` with `client_id`.
5. **Authorization Request**: Browser opens `GET /oauth/authorize` with `client_id`, `redirect_uri`, `response_type=code`, `code_challenge`, `code_challenge_method=S256`, `scope`, `state`, and optional `resource`.
   - Node.js stores a pending transaction and redirects (`302`) to `<frontend>/login?connection=mcp&transaction=<transactionId>`.
6. **Login & Consent Screen**:
   - After signing in on `/login`, the user is routed to `/oauth/consent?transaction=<transactionId>`.
   - `OauthConsentComponent` calls `GET /oauth/consent?transaction=<transactionId>` to render the client name, icon, and scopes.
7. **Consent Submission**:
   - **Approve**: Frontend sends `POST /oauth/consent` (authenticated with user JWT) with `{ transaction, decision: "approve" }`. Node.js creates a 60-second authorization code and returns `{ redirect_to: "<redirect_uri>?code=...&state=..." }`.
   - **Deny**: Frontend sends `POST /oauth/consent/deny` with `{ transaction }` → `{ redirect_to: "<redirect_uri>?error=access_denied&state=..." }`.
8. **Token Exchange**: Client calls `POST /oauth/token` with:
   ```json
   {
     "grant_type": "authorization_code",
     "client_id": "...",
     "code": "...",
     "redirect_uri": "...",
     "code_verifier": "..."
   }
   ```
   Node.js verifies PKCE (`S256`) and returns `{ access_token, token_type: "Bearer", expires_in, refresh_token, scope }`.
9. **MCP Tool Execution**: Client calls `POST /mcp` with `Authorization: Bearer <RS256 JWT>`.
   - MCP server verifies the RS256 signature against JWKS (`verifyOAuthJwt` in `mcp-server/src/auth.js`).
   - If no explicit token was saved via `set_auth_token`, `handleToolCall` (`mcp-server/src/tools.js`) routes the call to **Internal MCP APIs** (`/api/mcp/diagrams*`) using `X-Internal-MCP-Key` and `X-DbNexus-User: user_<userId>`.

---

### Flow B: Manual Token (`set_auth_token`) / Public API v1 Flow

```mermaid
sequenceDiagram
    participant Client as MCP Client
    participant MCP as MCP Server
    participant UI as Angular Frontend
    participant API as Node.js Backend

    Client->>MCP: 1. tools/call: authorize
    MCP-->>Client: Login URL (<webUrl>/login?connection=mcp&client=...)

    UI->>API: 2. User logs in & visits /get-oauth -> POST /public/v1/oauth/issue
    API-->>UI: { access_token: "mcp_..." }

    Client->>MCP: 3. tools/call: set_auth_token { token: "mcp_..." }
    MCP->>API: GET /public/v1/diagrams (Authorization: Bearer mcp_...)
    API-->>MCP: { statusCode: 200, data: [...] }
    MCP->>MCP: saveToken() to config.tokenFilePath
    MCP-->>Client: "OAuth token verified... Found N diagram(s)"

    Client->>MCP: 4. tools/call: list_diagrams / get_diagram / create_diagram / update_diagram / delete_diagram
    MCP->>API: GET/POST/PUT/DELETE /public/v1/diagrams* (Authorization: Bearer mcp_...)
    API-->>MCP: { statusCode, message, data }
    MCP-->>Client: JSON-RPC tool result
```

#### Token Priority in `mcp-server/src/tools.js`
1. `loadExplicitSavedToken()` — If a token was explicitly saved via `set_auth_token` (stored in `config.tokenFilePath`), it takes precedence over `context.jwtUser` and `context.bearerToken`, and routes calls to `/public/v1/diagrams*`.
2. `context.jwtUser` — Used when connected via OAuth 2.1 SSO without an explicit `set_auth_token` override; routes calls to `/api/mcp/diagrams*`.
3. `resolveRequestToken(context.bearerToken)` — Uses request Bearer token (`mcp_...` / `dbn_...`) or `config.envToken`; routes calls to `/public/v1/diagrams*`.
4. Calling the `logout` tool deletes `config.tokenFilePath` via `clearSavedToken()`, restoring OAuth SSO (`context.jwtUser`) if present.

---

## 3. API Endpoint Reference

### 3.1 MCP Server (`mcp-server/src/index.js`)

| Method | Path | Auth | Request Payload | Response |
| :--- | :--- | :--- | :--- | :--- |
| `GET` | `/health` | None | — | `{ status: "ok", service: "dbnexus-mcp-server", transport: "http" }` |
| `GET` | `/.well-known/oauth-protected-resource/mcp` | None | — | `{ resource, authorization_servers, scopes_supported, bearer_methods_supported }` |
| `GET` | `/.well-known/oauth-authorization-server` | None | — | OAuth 2.1 metadata JSON |
| `POST` | `/mcp` | `Bearer <JWT \| mcp_... \| dbn_...>` | JSON-RPC 2.0 `{ jsonrpc: "2.0", id, method, params }` | JSON-RPC 2.0 response (`200`), `202`, or `401` |

### 3.2 Node.js OAuth 2.1 Endpoints (`src/routes/mcpOAuth.routes.ts`)

| Method | Path | Auth | Request | Response |
| :--- | :--- | :--- | :--- | :--- |
| `GET` | `/.well-known/oauth-authorization-server` | None | — | `{ issuer, authorization_endpoint, token_endpoint, jwks_uri, revocation_endpoint, registration_endpoint, ... }` |
| `GET` | `/.well-known/jwks.json` | None | — | `{ keys: [...] }` |
| `POST` | `/oauth/register` | None | `{ client_name?, redirect_uris, scope?, grant_types?, response_types?, token_endpoint_auth_method? }` | `201 { client_id, client_name, redirect_uris, ... }` |
| `GET` | `/oauth/authorize` | None | Query: `client_id, redirect_uri, response_type=code, code_challenge, code_challenge_method=S256, scope?, state?, resource?` | `302` to Frontend `/login?connection=mcp&transaction=...` |
| `GET` | `/oauth/consent` | None | Query: `transaction` | `{ transaction, client_id, client_name, scope, scopes[], resource }` |
| `POST` | `/oauth/consent` | `authMiddleware` | `{ transaction, decision: "approve" \| "deny" }` | `{ redirect_to }` (or `302`) |
| `POST` | `/oauth/consent/deny` | None | `{ transaction }` | `{ redirect_to }` |
| `POST` | `/oauth/token` | None | `{ grant_type, client_id, code?, redirect_uri?, code_verifier?, refresh_token?, resource? }` | `{ access_token, token_type: "Bearer", expires_in, refresh_token, scope }` |
| `POST` | `/oauth/revoke` | None | `{ token }` | `200 {}` |

### 3.3 Internal MCP APIs (`mcp-server` → Node.js `mcpOAuth.routes.ts`)
Headers: `X-Internal-MCP-Key: <internalSecret>`, `X-DbNexus-User: user_<userId>`.  
Each endpoint enforces `assertPublicApiEnabledForMcp(method, path)` from Admin **Public APIs** (`USE IN MCP`).

| Method | Path | Query / Body Payload | Response |
| :--- | :--- | :--- | :--- |
| `GET` | `/api/mcp/diagrams` | Query: `search?`, `page?`, `limit?` | `{ success: true, data: [{ diagram_id, id, diagram_name, database_type, workspace_id, created_at, updated_at }], pagination: { page, limit, total_records, total_pages } }` |
| `GET` | `/api/mcp/diagrams/:diagram_id` | Path: `diagram_id` (`1774` or `diag_1774`) | `{ success: true, data: { diagram_id, id, diagram_name, database_type, dbml, layout? } }` |
| `POST` | `/api/mcp/diagrams` | `{ name, workspaceId?, diagramDbml? \| dbml_code?, layout? }` | `201 { success: true, message, data: { diagram_id, id, diagram_name, dbml, layout? } }` |
| `PUT` | `/api/mcp/diagrams/:diagram_id` | `{ name?, diagramDbml? \| dbml_code?, layout? }` | `{ success: true, message, data: { diagram_id, id, diagram_name, dbml, layout? } }` |
| `DELETE` | `/api/mcp/diagrams/:diagram_id` | Path: `diagram_id` | `{ success: true, message }` |

### 3.4 Public API v1 & Admin Endpoints (`src/routes/publicApi.routes.ts`)
Public Diagram CRUD uses `apiKeyAuthMiddleware` (`Authorization: Bearer <mcp_... | dbn_...>`) → `checkSubscriptionStatus` → `assertPublicApiEnabledForMcp` + plan feature checks.

| Method | Path | Auth | Query / Body Payload | Response |
| :--- | :--- | :--- | :--- | :--- |
| `GET` | `/public/v1/diagrams` | `Bearer <mcp_ \| dbn_>` | Query: `workspaceId?`, `userId?` | `{ statusCode: 200, message, data: [...] }` |
| `GET` | `/public/v1/diagrams/:id` | `Bearer <mcp_ \| dbn_>` | Query: `userId?` | `{ statusCode: 200, message, data: {...} }` |
| `POST` | `/public/v1/diagrams` | `Bearer <mcp_ \| dbn_>` | `{ name, workspaceId?, diagramDbml?, layout? }` | `201 { statusCode: 201, message, data: {...} }` |
| `PUT` | `/public/v1/diagrams/:id` | `Bearer <mcp_ \| dbn_>` | `{ name?, diagramDbml?, layout? }` | `{ statusCode: 200, message, data: {...} }` |
| `DELETE` | `/public/v1/diagrams/:id` | `Bearer <mcp_ \| dbn_>` | — | `{ statusCode: 200, message }` |
| `POST` | `/public/v1/oauth/issue` | `authMiddleware` | Issues `mcp_...` token for logged-in user | `{ statusCode: 200, data: { access_token, ... } }` |
| `POST` | `/public/v1/oauth/authorize` | `authMiddleware` | Manual OAuth code generation | `{ statusCode: 200, data: { code, ... } }` |
| `POST` | `/public/v1/oauth/token` | None | Exchange manual OAuth code for `mcp_...` token | `{ statusCode: 200, data: { access_token, ... } }` |
| `GET` | `/public/v1/openapi.json` | None | — | OpenAPI 3.0 JSON (filtered by `is_visible`) |
| `GET` | `/public/v1/guide-config` | None | — | Visible Public API endpoint configs |
| `GET` | `/api/admin/api-guide-endpoints` | Super Admin | Query: `page, limit, search, sortColumn, sortAsc` | Paginated Public APIs config (`is_visible` = **USE IN MCP**) |
| `PUT` | `/api/admin/api-guide-endpoints` | Super Admin | `{ endpoints: [{ endpoint_key, is_visible }] }` | `{ statusCode: 200, message }` |
| `GET` | `/api/admin/api-guide-endpoints/:key` | Super Admin | — | Single endpoint documentation config |
| `PUT` | `/api/admin/api-guide-endpoints/:key` | Super Admin | `{ summary?, description?, parameters?, sample_request?, request_fields?, responses?, response_fields?, sample_response?, is_visible? }` | `{ statusCode: 200, message, data }` |
| `GET` | `/api/profile/api-keys` | `authMiddleware` | — | List user's `dbn_...` API keys |
| `POST` | `/api/profile/api-keys` | `authMiddleware` | `{ name }` | Create `dbn_...` API key |
| `DELETE` | `/api/profile/api-keys/:id` | `authMiddleware` | — | Revoke `dbn_...` API key |
