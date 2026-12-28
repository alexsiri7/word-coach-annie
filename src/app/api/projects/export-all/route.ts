import { NextRequest, NextResponse } from "next/server";
import { prisma } from "@/lib/db";
import { getCurrentUserId } from "@/lib/api-auth";
import { isGoogleAuthMode } from "@/lib/auth";
import archiver from "archiver";
import { PassThrough } from "stream";
import { exportProjectJson } from "@/lib/export-json";
import { logger } from "@/lib/logger";

const MAX_ZIP_ENTRY_BYTES = 255;

export async function GET(request: NextRequest) {
  try {
    const userId = getCurrentUserId(request);
    // In Google auth mode (multi-user), a null userId means unauthenticated — reject.
    // In API_TOKEN mode (single-user), userId is always null; allow and export all projects.
    if (isGoogleAuthMode() && !userId) {
      logger.warn("GET /api/projects/export-all: rejected — userId is null");
      return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
    }
    const projects = await prisma.project.findMany({
      where: userId ? { userId } : {},
      select: { id: true, title: true },
      orderBy: { title: "asc" },
    });

    if (projects.length === 0) {
      return NextResponse.json({ error: "No projects found" }, { status: 404 });
    }

    const timestamp = new Date().toISOString().slice(0, 10);
    const filename = `annie-export-${timestamp}.zip`;

    // Stream the ZIP directly — never buffer the whole archive in memory.
    const archive = archiver("zip", { zlib: { level: 9 } });
    const passthrough = new PassThrough();
    archive.pipe(passthrough);

    // Forward archiver internal errors (EventEmitter 'error' events) to the
    // passthrough stream. Without this listener, Node.js would throw an
    // unhandled 'error' event, crashing the server process.
    archive.on("error", (err) => {
      logger.error("GET /api/projects/export-all: archiver internal error", err);
      passthrough.destroy(err);
    });

    // Kick off archive population in the background; archiver writes to passthrough
    // as each project is appended and finalized.
    async function populateArchive() {
      for (const project of projects) {
        const data = await exportProjectJson(project.id);
        const suffix = `-${project.id}.json`;
        const maxTitleBytes = Math.max(
          0,
          MAX_ZIP_ENTRY_BYTES - Buffer.byteLength(suffix, "utf8")
        );
        const safeTitle = project.title
          .replace(/[^a-zA-Z0-9]/g, "_")
          .slice(0, maxTitleBytes);
        // Keep entry names within filesystem limits while preserving -<id> uniqueness.
        archive.append(JSON.stringify(data, null, 2), {
          name: `${safeTitle}${suffix}`,
        });
      }
      await archive.finalize();
    }

    populateArchive().catch((err) => {
      logger.error("GET /api/projects/export-all: archive error", err);
      passthrough.destroy(err);
    });

    // Wrap the Node.js PassThrough in a Web ReadableStream.
    // Note: this uses a push model without backpressure — under a slow client,
    // chunks may accumulate in the Web Streams internal queue. Acceptable given
    // the primary goal is avoiding full-buffer OOM; true backpressure is a
    // follow-up concern.
    const readable = new ReadableStream({
      start(controller) {
        passthrough.on("data", (chunk: Buffer) => {
          try {
            controller.enqueue(chunk);
          } catch (err) {
            // Stream already cancelled/errored (client disconnected) — stop feeding it.
            passthrough.destroy();
            // Log if this is not the expected already-closed TypeError, for debuggability.
            const msg = err instanceof Error ? err.message : String(err);
            if (!msg.includes("Controller is already closed") && !msg.includes("Invalid state")) {
              logger.error("GET /api/projects/export-all: unexpected error in stream enqueue", err);
            }
          }
        });
        passthrough.on("end", () => {
          try { controller.close(); } catch { /* already closed */ }
        });
        passthrough.on("error", (err) => {
          logger.error("GET /api/projects/export-all: export stream passthrough error", err);
          try { controller.error(err); } catch { /* controller already in errored state */ }
        });
      },
      cancel() {
        // Called by the Web Streams runtime when the client disconnects.
        // Destroying the PassThrough signals the archiver pipeline to stop,
        // releasing Prisma connections and Node.js stream resources.
        passthrough.destroy();
      },
    });

    return new Response(readable, {
      headers: {
        "Content-Type": "application/zip",
        "Content-Disposition": `attachment; filename="${filename}"`,
      },
    });
  } catch (error) {
    logger.error("GET /api/projects/export-all error", error);
    return NextResponse.json(
      { error: "Internal server error" },
      { status: 500 }
    );
  }
}
