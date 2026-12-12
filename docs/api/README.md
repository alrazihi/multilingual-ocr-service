> API contract reference for Sowft DocuCore. Endpoint inventory
> verified against `app.js` route registrations during the repository
> organisation (Dec 2026). `/api` and `/health` keep the legacy
> `"service": "multilingual-ocr-service"` identifier for compatibility.

# API Reference — Multilingual OCR Service

## Base URL
- **Production (Docker)**: `http://localhost:5001`
- **Native Windows/Linux**: `http://localhost:5001` (or configured port)

All paths are relative to the base URL unless noted otherwise.

---

## Authentication

| Method | Header | Example |
|--------|--------|---------|
| API Key | `x-api-key` | `x-api-key: key-12345` |
| OAuth2 Bearer | `Authorization` | `Authorization: Bearer eyJhbGciOiJ...` |

Multiple API keys can be configured via the `API_KEYS` environment variable
(comma-separated list). CORS is restricted to configured origins (no wildcard).

---

## Endpoints

### `GET /health`

Health check endpoint. Returns `200 OK` with `{ ok: true }` if the service is
running and connected to required dependencies.

**Response**: `200 OK` — `{ ok: true }`

---

### `GET /health/ready`

Readiness check. Returns `200 OK` if the service is ready to accept requests
(DB reachable, Redis job queue available, OCR engines loaded). Returns `503`
if any dependency is unavailable.

**Response**:
- `200 OK` — `{ ready: true }`
- `503 Service Unavailable` — `{ error: "dependency unavailable", detail: "..." }`

---

### `POST /execute`

Execute a pipeline against input data. **Requires authentication**.

```http
POST /execute
Content-Type: application/json
x-api-key: <key>  OR  Authorization: Bearer <jwt>

{
  "pipelineId": "invoice-pipeline",
  "input": {
    "tenantId": "t1",
    "title": "Invoice 1",
    "content": "Invoice total $100",
    "metadata": { "owner": "alice" }
  },
  "opts": {
    "idempotencyKey": "key-abc",
    "engine": "tesseract-native"
  }
}
```

**Response**: `202 Accepted`
```json
{
  "executionId": "exec_12345_abc",
  "status": "queued",
  "currentStepId": "ingest"
}
```

Error responses:
- `400` — `pipelineId` and `input` required
- `401` — authentication required
- `403` — insufficient permission (tenant isolation)
- `500` — pipeline engine not initialized / execution failed

---

### `GET /executions/:id`

Retrieve execution status and step results.

**Response**: `200 OK` — `{ execution: { id, pipelineId, status, stepResults, ... } }`
- `404` — execution not found

---

### `GET /executions`

List executions with optional filtering.

Query parameters:
- `pipelineId` — filter by pipeline
- `status` — filter by execution status (`queued`, `running`, `succeeded`, `failed`)
- `tenantId` — filter by tenant

**Response**: `200 OK` — `{ executions: [...] }`

---

### `POST /pipelines`

Register a new pipeline definition.

```http
POST /pipelines
Content-Type: application/json
x-api-key: <key>

{
  "name": "Invoice Processing",
  "tenantId": "t1",
  "status": "active",
  "steps": [
    { "id": "ingest", "type": "ingest", "entry": true, "config": {} },
    { "id": "classify", "type": "classify", "config": {} },
    { "id": "ocr", "type": "ocr", "config": { "engine": "tesseract-native", "language": "eng" } },
    { "id": "file", "type": "file", "config": { "tenantId": "t1" } }
  ]
}
```

**Response**: `200 OK` — `{ success: true, pipeline: { ... } }`
- `400` — validation errors (missing name, unknown step type, duplicate IDs)
- `401` — authentication required

---

### `GET /pipelines`

List pipelines with optional tenant and status filtering.

Query: `tenantId`, `status` (`draft`, `active`, `disabled`, `archived`)

**Response**: `200 OK` — `{ pipelines: [...] }`

---

### `GET /pipelines/:id`

Retrieve a single pipeline definition.

**Response**: `200 OK` — `{ pipeline: { ... } }`
- `404` — pipeline not found

---

### `DELETE /pipelines/:id`

Archive (disable) a pipeline.

**Response**: `200 OK` — `{ success: true, pipeline: { ... } }`
- `404` — pipeline not found

---

### `POST /webhooks/register`

Register a new webhook endpoint.

```http
POST /webhooks/register
Content-Type: application/json
x-api-key: <key>

{
  "url": "https://example.com/ocr-webhook",
  "secret": "wh-secret-key",
  "retries": 3,
  "backoff": 1000,
  "idempotencyKeys": true
}
```

**Response**: `200 OK` — `{ endpoint: { id, url, secret: "***", idempotencyKeys, retries, backoff } }`
- `400` — validation errors

---

### `GET /webhooks/endpoints`

List all registered webhook endpoints.

**Response**: `200 OK` — `{ endpoints: [{ id, url, ... }] }`

---

### `GET /webhooks/endpoints/:id/deliveries`

List delivery history for a webhook endpoint.

**Response**: `200 OK` — `{ deliveries: [{ id, event, status, attempts, ... }] }`
- `404` — endpoint not found

---

### `POST /webhooks/emit`

Emit a webhook event to a registered endpoint.

```http
POST /webhooks/emit
Content-Type: application/json
x-api-key: <key>

{
  "endpointId": "wh-endpoint-1",
  "event": "pipeline.succeeded",
  "payload": { "executionId": "exec-1", "step": "ocr" }
}
```

**Response**: `200 OK` — `{ success: true }`
- `400` — endpoint not found / event error
- `401` — authentication required

---

### `GET /openapi.json`

Download the OpenAPI 3.0 specification for this API.

**Response**: `200 OK` — OpenAPI 3.0 JSON document

---

## Error Format

All error responses follow a consistent JSON format:

```json
{
  "error": "Human-readable error title",
  "details": "Optional technical details (not shown to end users in prod)",
  "code": "Optional machine-readable error code"
}
```

HTTP status codes indicate the class of error:
- `400` — Bad request (missing/invalid parameters)
- `401` — Unauthorized (authentication failed)
- `403` — Forbidden (insufficient permission / tenant isolation)
- `422` — Unprocessable entity (validation failed)
- `500` — Internal server error

---

## Versioning

The API follows semantic versioning. The current version is `v1`. Backward-
compatible changes are made via query parameters or optional fields; breaking
changes are accompanied by a version bump and deprecation notices in the
OpenAPI spec.

---

## Rate Limiting

Unauthenticated requests are rate-limited at 60 requests per minute per IP.
Authenticated requests are limited at 1000 requests per minute per API key.
Rate limit headers (`X-RateLimit-Limit`, `X-RateLimit-Remaining`, `X-RateLimit-Reset`)
are included in all responses.

---

## SDKs

Official SDKs are available for:
- **Node.js** (`npm install @multilingual-ocr/api-client`)
- **Python** (`pip install multilingual-ocr-sdk`)
- **Go** (`go get github.com/alrazihi/multilingual-ocr/api`)

SDKs handle authentication, pagination, and error translation.
