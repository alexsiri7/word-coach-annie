"use client";

import { useState, useEffect, useCallback } from "react";
import { Loader2, Plug, RefreshCw, Trash2 } from "lucide-react";
import { Button } from "@/components/ui/button";
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from "@/components/ui/alert-dialog";
import { apiPath } from "@/lib/api-path";

interface McpGrantSummary {
  id: string;
  clientName: string;
  createdAt: string;
  lastUsedAt: string;
}

function formatDate(iso: string): string {
  return new Date(iso).toLocaleDateString(undefined, { year: "numeric", month: "short", day: "numeric" });
}

const appName = (grant: McpGrantSummary) => grant.clientName.trim() || "Unnamed app";

/** Settings card listing the MCP clients the user approved, each revocable (#1573). */
export function ConnectedAppsCard() {
  const [grants, setGrants] = useState<McpGrantSummary[] | null>(null);
  const [loading, setLoading] = useState(true);
  const [revokeTarget, setRevokeTarget] = useState<McpGrantSummary | null>(null);
  const [revoking, setRevoking] = useState(false);
  const [revokeError, setRevokeError] = useState("");

  const loadGrants = useCallback(() => {
    setLoading(true);
    fetch("/api/account/mcp-grants")
      .then((res) => {
        if (!res.ok) throw new Error(`connected apps fetch failed: ${res.status}`);
        return res.json();
      })
      .then((data: { grants: McpGrantSummary[] }) => setGrants(data.grants))
      .catch((err) => {
        console.error(err);
        setGrants(null);
      })
      .finally(() => setLoading(false));
  }, []);

  useEffect(() => {
    loadGrants();
  }, [loadGrants]);

  const handleRevoke = async () => {
    if (!revokeTarget) return;
    setRevoking(true);
    setRevokeError("");
    try {
      const res = await fetch(apiPath`/api/account/mcp-grants/${revokeTarget.id}`, {
        method: "DELETE",
        headers: { "X-CSRF-Protection": "1" },
      });
      if (!res.ok && res.status !== 404) throw new Error(`connected app revoke failed: ${res.status}`);
      setGrants((prev) => prev?.filter((g) => g.id !== revokeTarget.id) ?? prev);
      setRevokeTarget(null);
    } catch (err) {
      console.error("Failed to revoke connected app", err);
      setRevokeError("Couldn't revoke it. Try again.");
    } finally {
      setRevoking(false);
    }
  };

  return (
    <>
      <div className="glass-card p-6 mt-6">
        <div className="flex items-center gap-2 mb-1">
          <Plug className="h-4 w-4 text-accent" />
          <h2 className="text-lg font-semibold text-text-primary">Connected apps</h2>
        </div>
        <p className="text-sm text-text-secondary mb-4">
          AI assistants you allowed to use Annie&apos;s MCP tools as you. Revoking one disconnects it at once; signing out
          disconnects them all.
        </p>

        {loading ? (
          <div className="flex items-center justify-center py-4">
            <div className="h-5 w-5 border-2 border-accent border-t-transparent rounded-full animate-spin" />
          </div>
        ) : grants ? (
          grants.length > 0 ? (
            <ul className="divide-y divide-border">
              {grants.map((grant) => (
                <li key={grant.id} className="flex items-center justify-between gap-3 py-2">
                  <div className="min-w-0">
                    <p className="text-sm text-text-primary truncate">{appName(grant)}</p>
                    <p className="text-xs text-text-muted">
                      Connected {formatDate(grant.createdAt)} · Last used {formatDate(grant.lastUsedAt)}
                    </p>
                  </div>
                  <Button
                    variant="outline"
                    size="sm"
                    onClick={() => {
                      setRevokeError("");
                      setRevokeTarget(grant);
                    }}
                    className="gap-1.5 shrink-0"
                  >
                    <Trash2 className="h-4 w-4" />
                    Revoke
                  </Button>
                </li>
              ))}
            </ul>
          ) : (
            <p className="text-sm text-text-muted">No connected apps.</p>
          )
        ) : (
          <div className="space-y-3">
            <p className="text-sm text-text-muted">Couldn&apos;t load your connected apps.</p>
            <Button variant="outline" size="sm" onClick={loadGrants} className="gap-1.5">
              <RefreshCw className="h-4 w-4" />
              Try again
            </Button>
          </div>
        )}
      </div>

      <AlertDialog open={revokeTarget !== null} onOpenChange={(open) => !open && setRevokeTarget(null)}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>Disconnect {revokeTarget ? appName(revokeTarget) : ""}?</AlertDialogTitle>
            <AlertDialogDescription>
              It loses access to your projects at once. To use it again, connect it again.
            </AlertDialogDescription>
          </AlertDialogHeader>
          {revokeError && <p className="text-xs text-red-500">{revokeError}</p>}
          <AlertDialogFooter>
            <AlertDialogCancel disabled={revoking}>Cancel</AlertDialogCancel>
            <AlertDialogAction
              onClick={(e) => {
                e.preventDefault();
                void handleRevoke();
              }}
              disabled={revoking}
            >
              {revoking ? <Loader2 className="h-4 w-4 animate-spin mr-1" /> : null}
              Revoke
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </>
  );
}
