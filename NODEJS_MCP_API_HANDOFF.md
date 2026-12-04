# dbNexus Node.js & Python MCP Endpoints Reference

---

## 1. Python MCP Server Endpoints (Exposed to AI Clients)

### `GET /health`
- **Purpose**: Health check endpoint to verify the Python MCP server is running and reachable over HTTP/tunnel.
- **How it interacts**: Called by monitoring tools, tunnel checks, or developers before connecting an AI client.
- **Response (`200`)**
```json
{
  "status": "ok",
  "service": "dbnexus-mcp-server",
  "transport": "http"
}
```

### `GET /.well-known/oauth-protected-resource/mcp`
- **Purpose**: OAuth 2.1 Protected Resource Metadata (RFC 9728). Tells the AI client which Authorization Server (`authorization_servers`) issues tokens for this MCP server and which scopes are supported.
- **How it interacts**: When an AI client (ChatGPT, Claude, Cursor) receives `401` from `POST /mcp`, it fetches this URL on the **Python MCP server**. Using `authorization_servers`, the AI client then discovers and calls the **Node.js backend** OAuth endpoints.
- **Response (`200`)**
```json
{
  "resource": "https://<mcp-host>/mcp",
  "authorization_servers": ["https://<nodejs-backend-host>"],
  "scopes_supported": ["diagram:list", "diagram:read"],
  "bearer_methods_supported": ["header"]
}
```

### `GET /.well-known/oauth-authorization-server`
- **Purpose**: Fallback OAuth 2.1 Authorization Server Metadata if an AI client probes the Python MCP origin instead of the Node.js backend origin.
- **How it interacts**: Points the AI client to the **Node.js backend** endpoints (`/oauth/authorize`, `/oauth/token`, `/.well-known/jwks.json`, `/oauth/register`, `/oauth/revoke`).
- **Response (`200`)**
```json
{
  "issuer": "https://<nodejs-backend-host>",
  "authorization_endpoint": "https://<nodejs-backend-host>/oauth/authorize",
  "token_endpoint": "https://<nodejs-backend-host>/oauth/token",
  "jwks_uri": "https://<nodejs-backend-host>/.well-known/jwks.json",
  "revocation_endpoint": "https://<nodejs-backend-host>/oauth/revoke",
  "registration_endpoint": "https://<nodejs-backend-host>/oauth/register",
  "response_types_supported": ["code"],
  "grant_types_supported": ["authorization_code", "refresh_token"],
  "code_challenge_methods_supported": ["S256"],
  "token_endpoint_auth_methods_supported": ["none"],
  "scopes_supported": ["diagram:list", "diagram:read"]
}
```

### `POST /mcp`
- **Purpose**: Main MCP JSON-RPC 2.0 endpoint (`initialize`, `tools/list`, `tools/call`).
- **How it interacts**:
  1. AI client calls `POST /mcp` on the **Python MCP server**.
  2. If `Authorization` header is missing/invalid, Python returns `401` with `WWW-Authenticate: Bearer resource_metadata="https://<mcp-host>/.well-known/oauth-protected-resource/mcp"`, triggering OAuth on Node.js.
  3. If `Authorization: Bearer <RS256_JWT>`, Python verifies the JWT using Node.js `GET /.well-known/jwks.json`, extracts `userId`, and forwards the tool action to Node.js **`/api/mcp/diagrams*`**.
  4. If `Authorization: Bearer <mcp_...|dbn_...>`, Python forwards the tool action directly to Node.js **`/public/v1/diagrams*`**.
  5. Python formats the Node.js JSON response into the MCP tool result (`content: [{ type: "text", text: "..." }]`) and returns it to the AI client.
- **Headers**: `Authorization: Bearer <RS256_JWT | mcp_... | dbn_...>`, `Content-Type: application/json`
- **Request**:
```json
{
  "jsonrpc": "2.0",
  "id": 1,
  "method": "tools/call",
  "params": {
    "name": "list_diagrams",
    "arguments": {}
  }
}
```
- **Response (`200`)**: JSON-RPC 2.0 response, or `401` with `WWW-Authenticate` header.

---

## 2. Node.js OAuth 2.1 & JWKS Endpoints

### `GET /.well-known/jwks.json`
- **Purpose**: Exposes the RSA public key(s) used by Node.js to sign OAuth 2.1 RS256 JWT access tokens.
- **How it interacts with Python**: **Python MCP server calls this endpoint** (and caches the key by `kid`) to cryptographically verify incoming `Authorization: Bearer <RS256_JWT>` tokens on `POST /mcp` without making a per-request auth call to Node.js.
- **Response (`200`)**
```json
{
  "keys": [
    {
      "kty": "RSA",
      "kid": "dbnexus-mcp-key-1",
      "use": "sig",
      "alg": "RS256",
      "n": "<base64url-modulus>",
      "e": "AQAB"
    }
  ]
}
```

### `GET /.well-known/oauth-authorization-server`
- **Purpose**: Standard OAuth 2.1 metadata discovery on the Node.js Authorization Server.
- **How it interacts**: AI clients call this on Node.js (using the URL from Python's `authorization_servers`) to locate `/oauth/register`, `/oauth/authorize`, and `/oauth/token`.

### `POST /oauth/register`
- **Purpose**: OAuth 2.1 Dynamic Client Registration (DCR). Registers the AI client's `redirect_uris` and issues a `client_id`.
- **How it interacts**: Called by the AI client directly on Node.js before opening the browser login flow. Python does not need to proxy this.
- **Request**:
```json
{
  "client_name": "ChatGPT",
  "redirect_uris": ["https://chatgpt.com/connector_platform_oauth_redirect"],
  "scope": "diagram:list diagram:read",
  "grant_types": ["authorization_code", "refresh_token"],
  "response_types": ["code"],
  "token_endpoint_auth_method": "none"
}
```
- **Response (`201`)**:
```json
{
  "client_id": "mcp_client_...",
  "client_name": "ChatGPT",
  "redirect_uris": ["https://chatgpt.com/connector_platform_oauth_redirect"],
  "grant_types": ["authorization_code", "refresh_token"],
  "response_types": ["code"],
  "token_endpoint_auth_method": "none"
}
```

### `GET /oauth/authorize`
- **Purpose**: Initiates the browser-based OAuth 2.1 PKCE login & consent flow.
- **How it interacts**: Opened in the user's browser by the AI client. Node.js creates a pending `transaction_id` and redirects to the Angular frontend (`/login?connection=mcp&transaction=...`). After consent, the AI client receives a `code` to exchange at `/oauth/token`, and the resulting JWT is sent to Python `POST /mcp`.
- **Query Params**: `client_id`, `redirect_uri`, `response_type=code`, `code_challenge`, `code_challenge_method=S256`, `scope`, `state`, `resource?`
- **Response (`302`)**: Redirects to `<DBNEXUS_WEB_URL>/login?connection=mcp&transaction=<transaction_id>`.

### `GET /oauth/consent?transaction=<transaction_id>`
- **Purpose**: Returns client metadata and requested scopes so the Angular consent page can display who is requesting access.
- **How it interacts**: Called by Angular (`OauthConsentComponent`), not by Python.
- **Response (`200`)**:
```json
{
  "transaction": "<transaction_id>",
  "client_id": "mcp_client_...",
  "client_name": "ChatGPT",
  "scope": "diagram:list diagram:read",
  "scopes": ["diagram:list", "diagram:read"],
  "resource": "https://<mcp-host>/mcp"
}
```

### `POST /oauth/consent`
- **Purpose**: Records the authenticated user's `approve` or `deny` decision and issues a short-lived (60s) authorization `code`.
- **How it interacts**: Called by Angular after user login. Node.js returns `redirect_to` with `?code=...&state=...` so the browser returns the `code` to the AI client.
- **Headers**: `Authorization: Bearer <user_login_jwt>`
- **Request**:
```json
{
  "transaction": "<transaction_id>",
  "decision": "approve"
}
```
- **Response (`200`)**:
```json
{
  "redirect_to": "<redirect_uri>?code=<auth_code>&state=<state>"
}
```

### `POST /oauth/consent/deny`
- **Purpose**: Allows denying an OAuth request before login.
- **How it interacts**: Called by Angular; returns `redirect_to` with `?error=access_denied&state=...` back to the AI client.
- **Request**:
```json
{
  "transaction": "<transaction_id>"
}
```
- **Response (`200`)**:
```json
{
  "redirect_to": "<redirect_uri>?error=access_denied&state=<state>"
}
```

### `POST /oauth/token`
- **Purpose**: Exchanges the authorization `code` (with PKCE `code_verifier`) or a `refresh_token` for an RS256 JWT `access_token` and `refresh_token`.
- **How it interacts**: Called by the AI client on Node.js. The returned `access_token` (signed with Node.js's RSA private key and `aud = https://<mcp-host>/mcp`) is what the AI client sends to **Python `POST /mcp`**.
- **Request (`authorization_code`)**:
```json
{
  "grant_type": "authorization_code",
  "client_id": "mcp_client_...",
  "code": "<auth_code>",
  "redirect_uri": "https://chatgpt.com/connector_platform_oauth_redirect",
  "code_verifier": "<pkce_verifier>",
  "resource": "https://<mcp-host>/mcp"
}
```
- **Response (`200`)**:
```json
{
  "access_token": "<RS256_JWT>",
  "token_type": "Bearer",
  "expires_in": 3600,
  "refresh_token": "<refresh_token>",
  "scope": "diagram:list diagram:read"
}
```

### `POST /oauth/revoke`
- **Purpose**: Revokes an OAuth access/refresh token.
- **How it interacts**: Called by the AI client on disconnect/logout.
- **Request**: `{ "token": "<token>" }`
- **Response (`200`)**: `{}`

---

## 3. Node.js Internal MCP Endpoints (Called by Python in OAuth RS256 JWT Mode)

- **Purpose**: Trusted server-to-server CRUD endpoints on Node.js for the Python MCP server after Python verifies the user's RS256 JWT via JWKS.
- **How it interacts with Python**: **Python calls these endpoints directly** over HTTP using `X-Internal-MCP-Key` (shared secret) and `X-DbNexus-User: user_<userId>` (from the verified JWT). Node.js enforces Admin **Public APIs (`USE IN MCP`)** toggles and returns JSON that Python passes back to the AI client.

**Required Headers**:
```http
Accept: application/json
Content-Type: application/json
X-Internal-MCP-Key: <INTERNAL_SECRET>
X-DbNexus-User: user_<userId>
```

### `GET /api/mcp/diagrams`
- **Purpose**: Lists all non-deleted diagrams owned by `userId` with search and pagination.
- **How Python calls/responds**: Called when the AI invokes `list_diagrams`. Python forwards `search`, `page`, `limit` query params and returns the JSON payload to the AI.
- **Query Params**: `search?` (string), `page?` (int, default `1`), `limit?` (int, default `20`, max `100`)
- **Response (`200`)**:
```json
{
  "success": true,
  "data": [
    {
      "diagram_id": "diag_1781",
      "id": 1781,
      "diagram_name": "Shopping Site Management",
      "database_type": "dbml",
      "workspace_id": 586,
      "created_at": "2026-12-04T06:12:18.488Z",
      "updated_at": "2026-12-04T06:14:58.448Z"
    }
  ],
  "pagination": {
    "page": 1,
    "limit": 20,
    "total_records": 1,
    "total_pages": 1
  }
}
```

### `GET /api/mcp/diagrams/:diagram_id`
- **Purpose**: Fetches a single diagram's DBML code and full canvas layout (`tables`, `relations`, `tableGroup`, `diagramProperties`, `diagramNotes`) if owned by `userId`.
- **How Python calls/responds**: Called when the AI invokes `get_diagram`. Accepts numeric ID (`1781`) or `diag_1781`.
- **Response (`200`)**:
```json
{
  "success": true,
  "data": {
    "diagram_id": "diag_1781",
    "id": 1781,
    "diagram_name": "Shopping Site Management",
    "database_type": "dbml",
    "dbml": "Table users {\n  id int [pk]\n}",
    "layout": {
      "tables": [],
      "relations": [],
      "tableGroup": [],
      "diagramProperties": [],
      "diagramNotes": []
    }
  }
}
```

### `POST /api/mcp/diagrams`
- **Purpose**: Creates a new diagram for `userId` from `diagramDbml` and/or `layout`, automatically syncing `TableGroup` and `Note` blocks into `diagramdbml` and persisting layout/groups/notes in PostgreSQL.
- **How Python calls/responds**: Called when the AI invokes `create_diagram`. Python sends the JSON body and returns the created `diagram_id`, `dbml`, and `layout` to the AI.
- **Request**:
```json
{
  "name": "Ecommerce Schema",
  "workspaceId": 586,
  "diagramDbml": "Table users {\n  id int [pk]\n}",
  "layout": {
    "tables": [
      { "name": "users", "posx": 80, "posy": 80, "color": "#337ab7" }
    ],
    "relations": [
      { "from": "orders.user_id", "to": "users.id", "color": "" }
    ],
    "tableGroup": [
      {
        "name": "Customer & Accounts",
        "color": "#DCEBFA",
        "posx": 0,
        "posy": 0,
        "isExpanded": true,
        "tables": ["users"]
      }
    ],
    "diagramNotes": [
      {
        "Notes_name": "Overview",
        "text": "Core customer entities",
        "posx": 40,
        "posy": 40,
        "width": 300,
        "height": 140,
        "color": "#FFE28B",
        "textColor": "#111827"
      }
    ]
  }
}
```
- **Response (`201`)**:
```json
{
  "success": true,
  "message": "Diagram created successfully",
  "data": {
    "diagram_id": "diag_1782",
    "id": 1782,
    "diagram_name": "Ecommerce Schema",
    "dbml": "...",
    "layout": {}
  }
}
```

### `PUT /api/mcp/diagrams/:diagram_id`
- **Purpose**: Updates an existing diagram's name, DBML code, and/or layout (`tables`, `relations`, `tableGroup`, `diagramNotes`) while preserving existing table positions if omitted.
- **How Python calls/responds**: Called when the AI invokes `update_diagram`.
- **Path Param**: `diagram_id` (`1781` or `diag_1781`)
- **Request**: `{ "name?": "...", "diagramDbml?": "...", "layout?": { ... } }`
- **Response (`200`)**:
```json
{
  "success": true,
  "message": "Diagram updated successfully",
  "data": {
    "diagram_id": "diag_1781",
    "id": 1781,
    "diagram_name": "Shopping Site Management",
    "dbml": "...",
    "layout": {}
  }
}
```

### `DELETE /api/mcp/diagrams/:diagram_id`
- **Purpose**: Deletes (soft-deletes) a diagram owned by `userId`.
- **How Python calls/responds**: Called when the AI invokes `delete_diagram`.
- **Path Param**: `diagram_id` (`1781` or `diag_1781`)
- **Response (`200`)**:
```json
{
  "success": true,
  "message": "Diagram deleted successfully"
}
```

---

## 4. Node.js Public API v1 Endpoints (Called by Python in `mcp_...` / `dbn_...` Token Mode)

- **Purpose**: Token-authenticated diagram CRUD endpoints used when a user provides a manual `mcp_...` OAuth token (from `/get-oauth` via `set_auth_token`) or a `dbn_...` API key instead of an OAuth RS256 JWT.
- **How it interacts with Python**: **Python forwards the user's Bearer token** in `Authorization: Bearer <mcp_...|dbn_...>` to Node.js. Node.js validates the token, subscription status, `public_api` entitlement, and Admin **Public APIs (`USE IN MCP`)** toggle, then returns the JSON response for Python to pass back to the AI client.

**Required Headers**:
```http
Accept: application/json
Content-Type: application/json
Authorization: Bearer <mcp_... or dbn_...>
```

| Method | Path | Purpose | Request Payload / Query | Response |
| :--- | :--- | :--- | :--- | :--- |
| `GET` | `/public/v1/diagrams` | List user's diagrams (also used by `set_auth_token` to validate tokens) | Query: `workspaceId?`, `userId?` | `{ "statusCode": 200, "message": "Diagrams fetched successfully", "data": [...] }` |
| `GET` | `/public/v1/diagrams/:id` | Fetch single diagram DBML + layout | Query: `userId?` | `{ "statusCode": 200, "message": "Diagram fetched successfully", "data": {...} }` |
| `POST` | `/public/v1/diagrams` | Create diagram + sync groups/notes | `{ "name": "...", "workspaceId?": 586, "diagramDbml?": "...", "layout?": {...}, "tableGroup?": [...], "diagramNotes?": [...] }` | `{ "statusCode": 201, "message": "Diagram created successfully", "data": {...} }` |
| `PUT` | `/public/v1/diagrams/:id` | Update diagram + sync groups/notes | `{ "name?": "...", "diagramDbml?": "...", "layout?": {...}, "tableGroup?": [...], "diagramNotes?": [...] }` | `{ "statusCode": 200, "message": "Diagram updated successfully", "data": {...} }` |
| `DELETE` | `/public/v1/diagrams/:id` | Delete diagram | — | `{ "statusCode": 200, "message": "Diagram deleted successfully" }` |

### Error Responses (Returned by Node.js to Python)
- `401 Unauthorized`: Invalid/missing/expired token or `X-Internal-MCP-Key` (`{ "success": false, "message": "..." }` or `{ "statusCode": 401, "message": "..." }`). Python should return an MCP tool error (or `authRequired` prompt on `401` in token mode).
- `403 Forbidden`: Endpoint disabled in Admin **Public APIs (`USE IN MCP`)**, plan expired, or feature not included in plan.
- `404 Not Found`: Diagram not found (`{ "success": false, "message": "Diagram not found" }`).
