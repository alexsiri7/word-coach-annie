import { describe, it, expect, vi, beforeEach } from "vitest";
import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { InMemoryTransport } from "@modelcontextprotocol/sdk/inMemory.js";

vi.mock("@/lib/ownership", () => ({
  assertProjectOwner: vi.fn(),
}));

vi.mock("@/lib/controllers/peer-review", () => ({
  PeerReviewController: {
    run: vi.fn(),
  },
}));

import { registerSkillTools } from "@/mcp/register/skills";
import { assertProjectOwner } from "@/lib/ownership";
import { PeerReviewController } from "@/lib/controllers/peer-review";
import { UserFacingError } from "@/lib/controllers/errors";

async function callRunPeerReview(userId: string | null, projectId: string) {
  const server = new McpServer({ name: "word-coach-annie", version: "1.0.0" });
  registerSkillTools({ server, userId, allowDestructive: false, allowedTools: null });
  const [clientTransport, serverTransport] = InMemoryTransport.createLinkedPair();
  const client = new Client({ name: "test", version: "1.0.0" });
  await Promise.all([server.connect(serverTransport), client.connect(clientTransport)]);
  try {
    return await client.callTool({ name: "run_peer_review", arguments: { projectId } });
  } finally {
    await client.close();
  }
}

describe("MCP run_peer_review tool", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    vi.mocked(assertProjectOwner).mockResolvedValue(undefined);
    vi.mocked(PeerReviewController.run).mockResolvedValue({ id: "rev-1" } as never);
  });

  it("passes the calling userId to PeerReviewController.run", async () => {
    const result = await callRunPeerReview("author-1", "proj-1");

    expect(result.isError).toBeUndefined();
    expect(assertProjectOwner).toHaveBeenCalledWith("proj-1", "author-1");
    expect(PeerReviewController.run).toHaveBeenCalledWith("proj-1", "author-1");
  });

  it("passes null userId in single-user mode", async () => {
    const result = await callRunPeerReview(null, "proj-1");

    expect(result.isError).toBeUndefined();
    expect(assertProjectOwner).toHaveBeenCalledWith("proj-1", null);
    expect(PeerReviewController.run).toHaveBeenCalledWith("proj-1", null);
  });

  it("refuses to run when the caller does not own the project", async () => {
    vi.mocked(assertProjectOwner).mockRejectedValueOnce(new UserFacingError("Project not found or access denied"));

    const result = await callRunPeerReview("other-user", "proj-1");

    expect(result.isError).toBe(true);
    expect(assertProjectOwner).toHaveBeenCalledWith("proj-1", "other-user");
    expect(PeerReviewController.run).not.toHaveBeenCalled();
  });
});
