# run_request

Invoke a Web-standard HTTP handler as if it were serving one request — **without
running a server**. Serverless/Lambda-style: one process per request.

```
echo '{"url":"http://localhost/api?name=David"}' | bun run_request.ts ./fixtures/hello.ts
```
```json
{"ok":true,"response":{"status":200,"headers":{"content-type":"application/json;charset=utf-8"},"body":"{\"hello\":\"David\"}","encoding":"utf8"}}
```

## Writing a handler

A handler is the standard fetch-handler convention (Bun, Cloudflare Workers,
Deno Deploy):

```ts
export default {
  async fetch(req: Request): Promise<Response> {
    return Response.json({ ok: true });
  },
};
```

It receives a real `Request` and returns a real `Response`. No knowledge of this
tool is required.

## Usage

```
bun run_request.ts <handler-file> < request.json
```

### Input (stdin) — one JSON object

| Field      | Type     | Notes                                                  |
|------------|----------|--------------------------------------------------------|
| `url`      | string   | **Required.** Full absolute URL.                       |
| `method`   | string   | Defaults to `GET`.                                     |
| `headers`  | object   | Header name → value. Optional.                         |
| `body`     | string   | Omit for no body.                                      |
| `encoding` | string   | `utf8` (default) or `base64` — how `body` is decoded.  |

### Output (stdout) — one JSON object

Branch on `ok`:

```json
{ "ok": true,  "response": { "status": 200, "headers": {}, "body": "...", "encoding": "utf8" } }
{ "ok": false, "error": { "kind": "threw", "message": "...", "stack": "..." } }
```

- `ok: true` — the handler **ran successfully**. An HTTP error status (404, 500)
  is still `ok: true`; it's a successful invocation that returned an error
  response.
- `ok: false` — the **invocation itself failed**. `error.kind` is one of
  `bad_input`, `import_failed`, `threw`, `bad_return`.
- `response.encoding` is `utf8` when the body is valid UTF-8 text, else `base64`.
- Exit code: `0` when `ok: true`, nonzero otherwise. **stdout JSON is the source
  of truth.**

## Notes

- **Env / secrets**: set them in the process environment; handlers read
  `Bun.env` / `process.env` as usual.
- **Timeouts**: not built in — the parent process kills the invocation if needed
  (it's one process per request).
- **Streaming**: a streamed `Response` is fully buffered before output.

## Develop

```
bun test
```

See `docs/superpowers/specs/2026-06-26-run-request-design.md` for the design.
