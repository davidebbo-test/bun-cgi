import { z } from "zod";

export const schema = {
  description: "Greet a user by name",
  input: z.object({
    name: z.string(),
    formal: z.boolean().optional(),
  }),
  output: z.object({ greeting: z.string() }),
};

export default {
  async fetch(req: Request): Promise<Response> {
    const parsed = schema.input.safeParse(await req.json());
    if (!parsed.success) {
      return Response.json(
        { error: "invalid input", issues: parsed.error.issues },
        { status: 400 },
      );
    }
    const { name, formal } = parsed.data;
    const greeting = `${formal ? "Good day" : "Hi"}, ${name}`;
    return Response.json({ greeting });
  },
};
