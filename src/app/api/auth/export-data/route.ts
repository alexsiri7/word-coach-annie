import { NextRequest, NextResponse } from "next/server";
import { prisma } from "@/lib/db";
import { getCurrentUserId } from "@/lib/api-auth";
import { isGoogleAuthMode } from "@/lib/auth";
import archiver from "archiver";
import { PassThrough } from "stream";
import { exportProjectJson } from "@/lib/export-json";
import {
  exportApiTokens,
  exportMcpGrants,
  exportProjectAccountData,
  exportUniverseJson,
  serializeOpportunity,
  serializeProvider,
  serializeWritingTask,
} from "@/lib/export-account-data";
import { logger } from "@/lib/logger";

export async function GET(request: NextRequest) {
  try {
    const userId = getCurrentUserId(request);
    // In Google auth mode (multi-user), a null userId means unauthenticated — reject.
    // In API_TOKEN mode (single-user), userId is always null; allow and export all data.
    if (isGoogleAuthMode() && !userId) {
      logger.warn("GET /api/auth/export-data: rejected — userId is null");
      return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
    }

    const user = userId
      ? await prisma.user.findUnique({ where: { id: userId } })
      : null;
    if (userId && !user) {
      logger.warn("GET /api/auth/export-data: rejected — userId not found in DB", { userId });
      return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
    }

    const ownedBy = userId ? { userId } : {};
    const [
      projects,
      universes,
      providers,
      opportunities,
      practiceTasks,
      aiSettings,
      consents,
      apiTokens,
      mcpGrants,
    ] = await Promise.all([
      prisma.project.findMany({
        where: ownedBy,
        select: { id: true, title: true, universeId: true },
        orderBy: { title: "asc" },
      }),
      prisma.universe.findMany({
        where: ownedBy,
        select: { id: true, title: true },
        orderBy: { title: "asc" },
      }),
      prisma.provider.findMany({ where: ownedBy, orderBy: { name: "asc" } }),
      prisma.opportunity.findMany({ where: ownedBy, orderBy: { closeDate: "asc" } }),
      prisma.writingTask.findMany({
        where: { projectId: null, ...ownedBy },
        orderBy: { createdAt: "asc" },
      }),
      userId
        ? prisma.userAiSettings.findUnique({ where: { userId } })
        : Promise.resolve(null),
      userId
        ? prisma.userConsent.findMany({ where: { userId } })
        : Promise.resolve([]),
      exportApiTokens(userId),
      exportMcpGrants(userId),
    ]);

    const timestamp = new Date().toISOString().slice(0, 10);
    const filename = `annie-full-export-${timestamp}.zip`;

    // Stream the ZIP directly — never buffer the whole archive in memory.
    const archive = archiver("zip", { zlib: { level: 9 } });
    const passthrough = new PassThrough();
    archive.pipe(passthrough);

    // Forward archiver internal errors to the passthrough stream.
    // Without this listener, Node.js would throw an unhandled 'error' event,
    // crashing the server process.
    archive.on("error", (err) => {
      logger.error("GET /api/auth/export-data: archiver internal error", err);
      passthrough.destroy(err);
    });

    // Kick off archive population in the background; archiver writes to passthrough
    // as each entry is appended and finalized.
    async function populateArchive() {
      if (user) {
        // Add profile (safe fields only)
        archive.append(
          JSON.stringify(
            {
              id: user.id,
              email: user.email,
              name: user.name,
              picture: user.picture,
              createdAt: user.createdAt.toISOString(),
              updatedAt: user.updatedAt.toISOString(),
            },
            null,
            2
          ),
          { name: "profile.json" }
        );

        // Add AI settings (omit apiKey for security)
        const safeAiSettings = aiSettings
          ? {
              model: aiSettings.model,
              customInstructions: aiSettings.customInstructions,
              coachingStyle: aiSettings.coachingStyle,
              responseLength: aiSettings.responseLength,
              chatWindowSize: aiSettings.chatWindowSize,
              messagesUntilCompression: aiSettings.messagesUntilCompression,
              compressionModel: aiSettings.compressionModel,
            }
          : null;
        archive.append(JSON.stringify(safeAiSettings, null, 2), {
          name: "ai-settings.json",
        });

        archive.append(
          JSON.stringify(
            consents.map((c) => ({
              feature: c.feature,
              consentGiven: c.consentGiven,
              updatedAt: c.updatedAt.toISOString(),
            })),
            null,
            2
          ),
          { name: "consents.json" }
        );
      }

      archive.append(JSON.stringify(providers.map(serializeProvider), null, 2), {
        name: "providers.json",
      });
      archive.append(JSON.stringify(opportunities.map(serializeOpportunity), null, 2), {
        name: "opportunities.json",
      });
      archive.append(JSON.stringify(practiceTasks.map(serializeWritingTask), null, 2), {
        name: "writing-tasks.json",
      });
      archive.append(JSON.stringify(apiTokens, null, 2), {
        name: "api-tokens.json",
      });
      archive.append(JSON.stringify(mcpGrants, null, 2), {
        name: "mcp-grants.json",
      });

      // The id suffix keeps titles that sanitize alike from overwriting each other.
      for (const project of projects) {
        const data = {
          ...(await exportProjectJson(project.id)),
          ...(await exportProjectAccountData(project)),
        };
        archive.append(JSON.stringify(data, null, 2), {
          name: `projects/${safeFilename(project.title)}-${project.id}.json`,
        });
      }
      for (const universe of universes) {
        const data = await exportUniverseJson(universe.id);
        archive.append(JSON.stringify(data, null, 2), {
          name: `universes/${safeFilename(universe.title)}-${universe.id}.json`,
        });
      }
      await archive.finalize();
      logger.info("GET /api/auth/export-data: exported data", {
        userId: userId ?? "api-token",
        mode: isGoogleAuthMode() ? "google-auth" : "api-token",
      });
    }

    populateArchive().catch((err) => {
      logger.error("GET /api/auth/export-data: archive error", err);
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
              logger.error("GET /api/auth/export-data: unexpected error in stream enqueue", err);
            }
          }
        });
        passthrough.on("end", () => {
          try { controller.close(); } catch { /* already closed */ }
        });
        passthrough.on("error", (err) => {
          logger.error("GET /api/auth/export-data: export stream passthrough error", err);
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
    logger.error("GET /api/auth/export-data error", error);
    return NextResponse.json(
      { error: "Internal server error" },
      { status: 500 }
    );
  }
}

function safeFilename(title: string) {
  return title.replace(/[^a-zA-Z0-9]/g, "_");
}
