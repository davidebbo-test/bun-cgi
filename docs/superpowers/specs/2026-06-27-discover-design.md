# Design: `discover` — handler schema catalog for model tool-use

**Date:** 2026-06-27
**Status:** Approved

## Goal

Given a folder of handlers (the same fetch-handler files that `run_request`
invokes), produce a machine-readable catalog of their I/O contracts so an LLM
can discover which "methods" exist and how to call them. The output maps
directly onto tool-use / function-calling APIs (Anthropic, OpenAI).

The HTTP route is implied by the file name and resolved by whatever logic calls
into this system; `discover` does not concern itself with routing. The **I/O
contract** is the point: it is what models read to call handlers correctly.

## Architecture

A second Bun CLI, `discover`, plus a small addition to the handler authoring
contract. Two units:

1. **Handler contract addition** — a handler may export, alongside `fetch`, a
   metadata object named `schema`:

   ```ts
   import { z } from "zod";

   export const schema = {
     description: "Greet a user by name",
     input: z.object({ name: z.string() }),    // optional
     output: z.object({ hello: z.string() }),  // optional
   };

   export default {
     async fetch(req: Request): Promise<Response> { /* ... */ },
   };
   ```

   `input`/`output` are Zod schemas; `description` is a string. All fields are
   optional, but a documented tool will have at least a `description` and
   `input`.

2. **`discover.ts`** — exports `discover(folder)` (testable, never crashes on a
   bad file) and a thin CLI wrapper that prints the catalog as JSON.

## Output (stdout JSON)

```json
{
  "handlers": [
    {
      "name": "hello",
      "description": "Greet a user by name",
      "input_schema":  { "type": "object", "properties": { "name": { "type": "string" } }, "required": ["name"] },
      "output_schema": { "type": "object", "properties": { "hello": { "type": "string" } }, "required": ["hello"] }
    }
  ],
  "skipped": [
    { "name": "helpers", "reason": "not a handler (no default.fetch export)" },
    { "name": "broken",  "reason": "import failed: <message>" }
  ]
}
```

- `name` — filename without the `.ts` extension. This is the implied route and a
  valid model tool name (`^[a-zA-Z0-9_-]{1,64}$` for typical filenames).
- `input_schema` / `output_schema` — JSON Schema produced by Zod 4's native
  `z.toJSONSchema()`. `null` when the corresponding Zod schema is not declared.
- The `handlers` array maps directly onto Anthropic tool-use
  (`name` / `description` / `input_schema`) or OpenAI function definitions.
  `output_schema` is extra, for the calling logic — tool-use APIs that lack an
  output field simply ignore it.

## Classification rules (per file in the folder)

Applied to each `*.ts` file:

1. **Skip `*.test.ts`** outright (not listed in `skipped`).
2. **Import throws** → `skipped` with `import failed: <message>`.
3. **No `default.fetch` function** → `skipped` with
   `not a handler (no default.fetch export)`. Lets helpers/utilities coexist in
   the folder.
4. **Has `fetch` but no `schema` export** → `skipped` with
   `handler missing schema export`. An undocumented handler is surfaced, not
   silently dropped.
5. **Has `schema`, but `input` or `output` is not a valid Zod type** → that
   field is emitted as `null`, the handler is still cataloged with whatever is
   valid, AND a `skipped` entry is added with `invalid schema: <field>`.
   (Visible, non-fatal.)

## Error handling

`discover` never crashes on an individual bad file — every per-file problem
becomes a `skipped` entry. Hard failures (nonzero exit + error JSON on stdout)
only for:

- The folder does not exist or is not a directory.

## Dependencies

- Adds `zod` (v4) to the project. Zod 4 provides `z.toJSONSchema()` natively, so
  no separate conversion library is needed.
- One existing fixture gains an example `schema` export so there is a real
  cataloged handler to demonstrate against.

## Testing

- **Unit**: Zod → JSON Schema conversion for a representative `schema` — an
  object with required and optional fields and a nested object — asserting the
  emitted JSON Schema shape.
- **Integration**: run `discover` over a dedicated fixtures folder containing:
  - a fully-documented handler (cataloged with both schemas),
  - a handler missing `schema` (skipped: missing schema),
  - a non-handler helper file (skipped: not a handler),
  - a file that throws on import (skipped: import failed).

  Assert both the `handlers` and `skipped` lists, and drive the CLI end-to-end
  (folder arg → stdout JSON).
