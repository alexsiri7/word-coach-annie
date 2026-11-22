import { offlineFetch } from "@/lib/offline/sync-queue";

/**
 * Unarchives a project, reporting a rejection (e.g. the 403 active-project limit)
 * through `onError`. A request queued while offline counts as success.
 */
export async function unarchiveProject(
  projectId: string,
  onError: (message: string) => void
): Promise<void> {
  const res = await offlineFetch(`/api/projects/${projectId}/archive`, { method: "DELETE" });
  if (res.ok) return;
  let message = "Failed to unarchive project. Please try again.";
  try {
    const data = await res.json();
    if (typeof data?.error === "string") message = data.error;
  } catch { /* ignore parse error */ }
  onError(message);
}
