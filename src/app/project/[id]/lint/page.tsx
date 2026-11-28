"use client";

import { use, useCallback, useEffect, useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { AlertTriangle, ArrowLeft, CircleX, ListChecks, RefreshCw } from "lucide-react";
import { Button } from "@/components/ui/button";
import { errorMessage } from "@/lib/response-error";
import type { Finding, LintResult, ObjectRef } from "@/lib/game/lint";

type Loaded = LintResult & {
  /** Room id → the LOCATION that holds it, where a room's finding links to. */
  locations: Map<string, string>;
};

export default function LintPage({ params }: { params: Promise<{ id: string }> }) {
  const { id: projectId } = use(params);
  const router = useRouter();
  const [loaded, setLoaded] = useState<Loaded | null>(null);
  const [loadError, setLoadError] = useState<string | null>(null);

  const load = useCallback(async () => {
    const get = async <T,>(path: string): Promise<T> => {
      const res = await fetch(`/api/projects/${projectId}/game/${path}`);
      if (!res.ok) throw new Error(await errorMessage(res, "Could not check the game"));
      return (await res.json()) as T;
    };
    const [lint, rooms] = await Promise.all([
      get<LintResult>("lint"),
      get<{ objects: { id: string; storyObjectId: string | null }[] }>("objects?kind=room"),
    ]);
    const locations = new Map(rooms.objects.flatMap((r) => (r.storyObjectId ? [[r.id, r.storyObjectId] as const] : [])));
    return { ...lint, locations };
  }, [projectId]);

  useEffect(() => {
    let cancelled = false;
    load().then(
      (result) => {
        if (!cancelled) setLoaded(result);
      },
      (error: Error) => {
        if (!cancelled) setLoadError(error.message);
      },
    );
    return () => {
      cancelled = true;
    };
  }, [load]);

  const rerun = () => {
    setLoaded(null);
    setLoadError(null);
    load().then(setLoaded, (error: Error) => setLoadError(error.message));
  };

  const hrefOf = (object: ObjectRef): string | null => {
    if (object.kind === "conversation") return `/project/${projectId}/conversations/${encodeURIComponent(object.id)}`;
    const location = object.kind === "room" ? loaded?.locations.get(object.id) : undefined;
    return location ? `/project/${projectId}?object=${encodeURIComponent(location)}` : null;
  };

  return (
    <div className="flex flex-col h-full overflow-hidden">
      <header className="flex items-center gap-3 px-4 py-2.5 border-b border-border bg-surface-raised flex-shrink-0">
        <Button
          variant="ghost"
          size="icon"
          className="h-8 w-8"
          onClick={() => router.push(`/project/${projectId}`)}
          aria-label="Back to project"
        >
          <ArrowLeft className="h-4 w-4" />
        </Button>
        <div className="flex items-center gap-2">
          <ListChecks className="h-4 w-4 text-text-muted" />
          <h1 className="text-sm font-medium">Linter</h1>
        </div>
        <Button size="sm" variant="outline" className="ml-auto gap-1" onClick={rerun} disabled={!loaded && !loadError}>
          <RefreshCw className="h-4 w-4" />
          Check again
        </Button>
      </header>
      <div className="flex-1 overflow-y-auto p-4">
        {loadError ? (
          <p className="text-sm text-danger">{loadError}</p>
        ) : !loaded ? (
          <div className="flex justify-center text-text-muted">
            <div className="h-6 w-6 border-2 border-accent border-t-transparent rounded-full animate-spin" />
          </div>
        ) : (
          <div className="max-w-3xl space-y-6">
            <p className="text-sm text-text-secondary">
              {loaded.errors.length === 0 && loaded.warnings.length === 0
                ? "The linter found nothing to fix."
                : `${count(loaded.errors.length, "error")} and ${count(loaded.warnings.length, "warning")}. Errors block an export; warnings do not.`}
            </p>
            <Findings title="Errors" findings={loaded.errors} hrefOf={hrefOf} />
            <Findings title="Warnings" findings={loaded.warnings} hrefOf={hrefOf} />
          </div>
        )}
      </div>
    </div>
  );
}

const count = (n: number, noun: string) => `${n} ${noun}${n === 1 ? "" : "s"}`;

function Findings({ title, findings, hrefOf }: { title: string; findings: Finding[]; hrefOf: (object: ObjectRef) => string | null }) {
  if (findings.length === 0) return null;
  return (
    <section>
      <h2 className="text-xs font-semibold uppercase tracking-wide text-text-muted mb-2">{title}</h2>
      <ul className="divide-y divide-border border border-border rounded-md">
        {findings.map((finding, i) => (
          <li key={i} className="flex gap-3 p-3">
            {finding.severity === "error" ? (
              <CircleX className="h-4 w-4 mt-0.5 flex-shrink-0 text-danger" aria-label="Error" />
            ) : (
              <AlertTriangle className="h-4 w-4 mt-0.5 flex-shrink-0 text-warning" aria-label="Warning" />
            )}
            <div className="min-w-0 space-y-1">
              <p className="text-sm">{finding.message}</p>
              <Place object={finding.object} field={finding.field} hrefOf={hrefOf} />
              {finding.related?.map((place, j) => (
                <Place key={j} object={place.object} field={place.field} hrefOf={hrefOf} />
              ))}
            </div>
          </li>
        ))}
      </ul>
    </section>
  );
}

function Place({ object, field, hrefOf }: { object: ObjectRef; field: string; hrefOf: (object: ObjectRef) => string | null }) {
  const href = hrefOf(object);
  const name = `${object.kind} ${object.id}`;
  return (
    <p className="text-xs text-text-muted font-mono break-all">
      {href ? (
        <Link href={href} className="text-accent hover:underline">
          {name}
        </Link>
      ) : (
        name
      )}
      {field && ` · ${field}`}
    </p>
  );
}
