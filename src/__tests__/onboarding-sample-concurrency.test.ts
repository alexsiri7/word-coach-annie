import { readFileSync } from "node:fs";
import path from "node:path";
import { afterAll, beforeAll, expect, it, vi } from "vitest";
import { NextRequest } from "next/server";
import { testPrisma } from "./setup";

vi.mock("@/lib/api-auth", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/lib/api-auth")>()),
  getCurrentUserId: vi.fn(),
}));

import { getCurrentUserId } from "@/lib/api-auth";
import { POST } from "@/app/api/onboarding/sample/route";

// Prisma's schema can't express a partial index, so the test database (built with `db push`)
// lacks it: take the statement from the migration that creates it in production.
const migration = readFileSync(
  path.resolve(__dirname, "../../prisma/migrations/20260515_unique_sample_project_per_user/migration.sql"),
  "utf8",
);
const createIndex = migration.slice(migration.indexOf("CREATE UNIQUE INDEX"));

beforeAll(async () => {
  await testPrisma.$executeRawUnsafe(createIndex);
});

afterAll(async () => {
  await testPrisma.$executeRawUnsafe(`DROP INDEX IF EXISTS "unique_sample_project_per_user"`);
});

it("creates one sample project when two requests race", async () => {
  const user = await testPrisma.user.create({ data: { email: "new@test.com", googleId: "g-new" } });
  vi.mocked(getCurrentUserId).mockReturnValue(user.id);
  const request = () => new NextRequest("http://localhost/api/onboarding/sample", { method: "POST" });

  const responses = await Promise.all([POST(request()), POST(request())]);

  expect(responses.map((r) => r.status).sort()).toEqual([200, 201]);
  expect(await testPrisma.project.count({ where: { userId: user.id } })).toBe(1);
});
