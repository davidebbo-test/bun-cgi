# Design: `run_request` — serverless-style HTTP handler invoker

**Date:** 2026-06-26
**Status:** Approved

## Goal

Run user-authored HTTP endpoint handlers without running an HTTP server.
Each request is handled by a single, isolated process invocation
(Lambda/serverless style). A CLI tool, `run_request`, receives a description
of an HTTP request, constructs real Web-standard `Request`/`Response` objects,
calls the user's handler as if it were serving live traffic, and emits the
resulting response.

## Why this works

Bun's HTTP handling is built on the standard Web `Request`/`Response` objects,
which exist independently of any server. `Bun.serve()` merely constructs a
`Request`, calls the `fetch(req)` handler, and serializes the returned
`Response`. `run_request` does exactly the same thing without opening a socket.

## Architecture

A single Bun CLI tool invoking one user handler file per process. Three units:

1. **Wire protocol** (`protocol.ts`) — JSON shapes for stdin input and stdout
   output, plus body encode/decode helpers. No I/O, pure functions; easy to
   unit-test.
2. **Invoker** (`run_request.ts`) — reads stdin, imports the handler file,
   builds a `Request`, calls the handler, serializes the `Response`, writes
   stdout.
3. **User handlers** — files exporting the Web-standard fetch handler:
   `export default { async fetch(req: Request): Promise<Response> {} }`.

Boundaries: the protocol module knows nothing about handlers or process I/O;
the invoker orchestrates; handlers know nothing about the wire format. The
handler contract is the de-facto standard (Cloudflare Workers, Deno Deploy,
Bun), so handlers are portable and require no custom knowledge.

## Wire protocol

### Input (stdin) — one JSON object

```json
{
  "method": "POST",
  "url": "https://example.com/foo?q=1",
  "headers": { "content-type": "application/json" },
  "body": "{\"hi\":true}",
  "encoding": "utf8"
}
```

- `method` — HTTP method string. Defaults to `"GET"` if omitted.
- `url` — full absolute URL so `new URL(req.url)` works in handlers. The caller
  may use any host (e.g. `http://localhost`).
- `headers` — object of header name → value. Optional.
- `body` — request body as a string, or omitted/`null` for no body.
- `encoding` — `"utf8"` (default) or `"base64"`. Determines how `body` is
  decoded into bytes before being attached to the `Request`.

### Output (stdout) — exactly one JSON object

Branch on `ok`:

```json
{ "ok": true, "response": { "status": 200, "headers": {}, "body": "...", "encoding": "utf8" } }
```

```json
{ "ok": false, "error": { "kind": "import_failed", "message": "...", "stack": "..." } }
```

- `ok: true` means the handler **ran successfully** and returned a `Response`.
  An HTTP error status (404, 500, ...) is still `ok: true` — it is a successful
  invocation that happened to return an error response.
- `ok: false` means the **invocation itself failed**. `error.kind` is one of:
  - `import_failed` — handler file missing, failed to import, or has no
    `default.fetch` function.
  - `threw` — the handler threw / rejected.
  - `bad_return` — the handler returned something that is not a `Response`.
  - `bad_input` — stdin was not valid JSON matching the input shape.
- `response.encoding` — `"utf8"` if the response body round-trips as valid
  UTF-8 text, otherwise `"base64"`.

Exit code mirrors the result: `0` for `ok: true`, nonzero for `ok: false`.
**stdout JSON is the source of truth**; the exit code is a convenience.

## Execution flow

1. Read and parse stdin JSON. (parse failure → `bad_input`)
2. Decode `body` per `encoding` into bytes (or none).
3. `await import(handlerPath)`; validate `default.fetch` is a function.
   (failure → `import_failed`)
4. Build `new Request(url, { method, headers, body })`.
5. `await handler.fetch(req)`.
   - throws/rejects → `threw`
   - result is not a `Response` → `bad_return`
6. `await response.arrayBuffer()`; choose `utf8` if the bytes are valid UTF-8
   text, else `base64`. Serialize `status`, `headers`, `body`, `encoding` to
   stdout as `{ ok: true, response }`.

## Decisions and scope

- **Handler path**: first CLI argument.
  `run_request ./handlers/foo.ts < request.json`
- **Output body encoding choice**: text bodies emitted as `utf8` when they
  round-trip as valid UTF-8, else `base64`. `content-type` is preserved in
  `headers` but not used to decide encoding.
- **Env / secrets**: provided via the process environment by the parent
  invoker. Handlers read `Bun.env` / `process.env` naturally; no special
  plumbing in the tool.
- **Timeout**: out of scope for the tool. Because it is process-per-request,
  the parent invoker enforces timeouts by killing the process. May be added as
  a self-enforced option later.
- **Streaming**: a handler may return a streamed `Response`; the tool fully
  buffers it before emitting. There is no streaming output — always exactly one
  JSON object on stdout.

## Testing

- **Unit**: `protocol.ts` encode/decode round-trips — utf8 and base64 bodies,
  missing body, header normalization.
- **Integration**: drive `run_request` by piping input JSON to stdin and
  asserting stdout JSON for sample handlers:
  - success 200 with JSON body
  - 404 response (asserts `ok: true`, status 404)
  - handler that throws (`ok: false`, `threw`)
  - missing / broken handler file (`ok: false`, `import_failed`)
  - binary response body (asserts `encoding: base64` round-trips)
  - request with a body the handler echoes back
