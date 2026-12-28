import { describe, it, expect, beforeEach } from "vitest";
import { NextRequest } from "next/server";
import { testPrisma } from "./setup";
import { POST } from "@/app/api/projects/[id]/copy-world-object/route";

describe("POST /api/projects/[id]/copy-world-object", () => {
  let projectId: string;

  beforeEach(async () => {
    for (const id of ["owner", "editor", "reader", "stranger"]) {
      await testPrisma.user.create({
        data: { id, email: `${id}@example.com`, googleId: id },
      });
      await testPrisma.universe.create({
        data: { id: `u-${id}`, title: id, userId: id },
      });
      await testPrisma.worldObject.create({
        data: { id: `wo-${id}`, universeId: `u-${id}`, type: "CHARACTER", name: id },
      });
    }
    projectId = (
      await testPrisma.project.create({ data: { title: "P", userId: "owner" } })
    ).id;
    await testPrisma.projectShare.createMany({
      data: [
        { projectId, email: "editor@example.com", role: "EDITOR" },
        { projectId, email: "reader@example.com", role: "READER" },
      ],
    });
  });

  it.each([
    ["editor", "wo-editor", 200, "Editor@Example.com"],
    ["owner", "wo-owner", 200, "owner@example.com"],
    ["reader", "wo-reader", 403, "reader@example.com"],
    ["stranger", "wo-stranger", 403, "stranger@example.com"],
    ["editor", "wo-owner", 403, "editor@example.com"],
    ["editor", "wo-missing", 404, "editor@example.com"],
    ["owner", undefined, 400, "owner@example.com"],
  ])("%s copying %s gets %i", async (user, worldObjectId, status, email) => {
    const req = new NextRequest(
      `http://localhost/api/projects/${projectId}/copy-world-object`,
      {
        method: "POST",
        headers: { "x-user-id": user, "x-user-email": email },
        body: JSON.stringify({ worldObjectId }),
      }
    );
    const res = await POST(req, { params: Promise.resolve({ id: projectId }) });
    expect(res.status).toBe(status);
    expect(await testPrisma.storyObject.count({ where: { projectId } })).toBe(
      status === 200 ? 1 : 0
    );
  });
});
