import { offlineFetch } from "@/lib/offline/sync-queue";
import { errorMessage } from "@/lib/response-error";
import { apiPath } from "@/lib/api-path";

/**
 * Unarchives a project, reporting a rejection (e.g. the 403 active-project limit)
 * through `onError`. A request queued while offline counts as success.
 */
export async function unarchiveProject(
  projectId: string,
  onError: (message: string) => void
): Promise<void> {
  const res = await offlineFetch(apiPath`/api/projects/${projectId}/archive`, { method: "DELETE" });
  if (res.ok) return;
  onError(await errorMessage(res, "Failed to unarchive project. Please try again."));
}
