import { z } from "zod";
import { PERSONAL_TOKEN_SCOPES } from "@/lib/personal-tokens";

export const AccountDeleteSchema = z.object({
  email: z.string().email("Must be a valid email address"),
});

export type AccountDeleteInput = z.infer<typeof AccountDeleteSchema>;

const apiTokenName = z.string().trim().min(1, "Name is required").max(100, "Name must be at most 100 characters");
const GAME_DEV_NEEDS_PROJECT = "A game-dev token needs a projectId";

/** A game-dev token names the one game it reaches; any other scope ignores a projectId. */
export const ApiTokenCreateSchema = z.discriminatedUnion(
  "scope",
  [
    z.object({
      name: apiTokenName,
      scope: z.literal("game-dev"),
      projectId: z.string({ error: GAME_DEV_NEEDS_PROJECT }).min(1, GAME_DEV_NEEDS_PROJECT),
    }),
    z.object({ name: apiTokenName, scope: z.enum(PERSONAL_TOKEN_SCOPES).exclude(["game-dev"]) }),
  ],
  { error: (issue) => (issue.code === "invalid_union" ? `Scope must be one of ${PERSONAL_TOKEN_SCOPES.join(", ")}` : undefined) },
);
