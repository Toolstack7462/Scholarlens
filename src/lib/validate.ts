import { z } from "zod";

export const createProjectSchema = z.object({
  title: z.string().trim().min(1, "Project title is required").max(200),
  researchQuestion: z.string().trim().max(1000).optional().default(""),
  orgId: z.uuid().nullish(),
});

export const chatSchema = z.object({
  projectId: z.uuid(),
  mode: z.enum(["docs", "general"]).default("docs"),
  message: z.string().trim().min(1, "Message is required").max(8000),
});

export const toolSchema = z.object({
  projectId: z.uuid(),
  tool: z.enum(["gap_finder", "abstract_improver", "methodology"]),
  input: z.string().trim().max(12000).optional().default(""),
});

export const exportSchema = z.object({
  title: z.string().trim().min(1).max(150).default("ScholarLens export"),
  content: z.string().min(1, "Nothing to export").max(200_000),
  citations: z
    .array(
      z.object({
        ref: z.string().max(10),
        filename: z.string().max(300),
        pageFrom: z.number().int().min(0),
        pageTo: z.number().int().min(0),
      })
    )
    .max(50)
    .default([]),
});

export const createOrgSchema = z.object({
  name: z.string().trim().min(2, "Name too short").max(120),
});

export const inviteSchema = z.object({
  email: z.email("Valid email required").max(320),
  role: z.enum(["admin", "member"]).default("member"),
});

export const memberActionSchema = z.object({
  userId: z.uuid(),
  role: z.enum(["admin", "member"]).optional(),
});

// Parses a request JSON body against a schema; returns data or an error string.
export async function parseBody<T>(
  request: Request,
  schema: z.ZodType<T>
): Promise<{ data: T; error: null } | { data: null; error: string }> {
  const raw = await request.json().catch(() => null);
  const result = schema.safeParse(raw ?? {});
  if (!result.success) {
    const first = result.error.issues[0];
    return { data: null, error: first ? first.message : "Invalid request" };
  }
  return { data: result.data, error: null };
}
