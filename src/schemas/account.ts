import { z } from "zod";
import { PERSONAL_TOKEN_SCOPES, type PersonalTokenScope } from "@/lib/personal-tokens";

export const AccountDeleteSchema = z.object({
  email: z.string().email("Must be a valid email address"),
});

export type AccountDeleteInput = z.infer<typeof AccountDeleteSchema>;

const tokenNameSchema = z.string().trim().min(1, "Name is required").max(100, "Name must be at most 100 characters");

const NON_GAME_DEV_SCOPES = PERSONAL_TOKEN_SCOPES.filter(
  (scope): scope is Exclude<PersonalTokenScope, "game-dev"> => scope !== "game-dev"
) as [Exclude<PersonalTokenScope, "game-dev">, ...Exclude<PersonalTokenScope, "game-dev">[]];

export const ApiTokenCreateSchema = z.discriminatedUnion("scope", [
  z.object({
    name: tokenNameSchema,
    scope: z.literal("game-dev"),
    projectId: z.string({ error: "A game-dev token needs a projectId" }).min(1, "A game-dev token needs a projectId"),
  }),
  z.object({
    name: tokenNameSchema,
    scope: z.enum(NON_GAME_DEV_SCOPES),
  }),
]);
