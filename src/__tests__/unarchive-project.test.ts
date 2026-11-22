import { describe, it, expect, vi, beforeEach } from "vitest";

vi.mock("@/lib/offline/sync-queue", () => ({ offlineFetch: vi.fn() }));

import { offlineFetch } from "@/lib/offline/sync-queue";
import { unarchiveProject } from "@/lib/unarchive-project";
import { ActiveProjectLimitError } from "@/lib/project-limit";

function respond(body: string, status: number) {
  vi.mocked(offlineFetch).mockResolvedValue(new Response(body, { status }));
}

describe("unarchiveProject", () => {
  const onError = vi.fn();

  beforeEach(() => {
    vi.clearAllMocks();
  });

  it("sends DELETE to the project's archive endpoint and reports nothing on success", async () => {
    respond(JSON.stringify({ status: "unarchived" }), 200);

    await unarchiveProject("p1", onError);

    expect(offlineFetch).toHaveBeenCalledWith("/api/projects/p1/archive", { method: "DELETE" });
    expect(onError).not.toHaveBeenCalled();
  });

  it("reports nothing when the request is queued offline", async () => {
    respond(JSON.stringify({ queued: true }), 202);

    await unarchiveProject("p1", onError);

    expect(onError).not.toHaveBeenCalled();
  });

  it("reports the server's message when the active project limit rejects it", async () => {
    const message = new ActiveProjectLimitError(3).message;
    respond(JSON.stringify({ error: message }), 403);

    await unarchiveProject("p1", onError);

    expect(onError).toHaveBeenCalledWith(message);
  });

  it("reports a generic message when the error body is not JSON", async () => {
    respond("Bad Gateway", 502);

    await unarchiveProject("p1", onError);

    expect(onError).toHaveBeenCalledWith("Failed to unarchive project. Please try again.");
  });
});
