import { z } from "zod";

export const TimelineEntryCreateSchema = z.object({
  label: z.string().min(1, "label is required"),
  description: z.string().optional(),
  attributes: z.string().optional(),
  orderIndex: z.number().int().optional(),
  projectId: z.string().optional(),
});

export const TimelineEntryUpdateSchema = z
  .object({
    label: z.string().min(1).optional(),
    description: z.string().optional(),
    attributes: z.string().optional(),
    orderIndex: z.number().int().optional(),
  })
  .refine((obj) => Object.values(obj).some((v) => v !== undefined), {
    message: "No fields to update",
  });

export const TimelineReorderSchema = z.object({
  orderedIds: z
    .array(
      z
        .string({ error: "orderedIds must contain only non-empty strings" })
        .min(1, "orderedIds must contain only non-empty strings"),
      { error: "orderedIds must be an array" }
    )
    .max(500, "orderedIds must contain at most 500 entries")
    .refine(
      (ids) => new Set(ids).size === ids.length,
      "orderedIds contains duplicate entries"
    ),
});

export type TimelineEntryCreateInput = z.infer<typeof TimelineEntryCreateSchema>;
export type TimelineEntryUpdateInput = z.infer<typeof TimelineEntryUpdateSchema>;
