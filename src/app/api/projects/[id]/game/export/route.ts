import { NextRequest, NextResponse } from "next/server";
import archiver from "archiver";
import { getCurrentUserId, verifyProjectAccess } from "@/lib/api-auth";
import { GameObjectsController } from "@/lib/controllers/game-objects";
import type { BundleFile } from "@/lib/game/export";
import { gameObjectErrorResponse } from "../objects/errors";

type Params = { params: Promise<{ id: string }> };

/** Every entry carries this date, so the same bundle zips to the same bytes. */
const ENTRY_DATE = new Date("2000-01-01T00:00:00Z");

async function zipOf(files: BundleFile[]): Promise<Buffer> {
  const archive = archiver("zip");
  const chunks: Buffer[] = [];
  archive.on("data", (chunk: Buffer) => chunks.push(chunk));
  const ended = new Promise<void>((resolve, reject) => {
    archive.on("end", resolve);
    archive.on("error", reject);
  });
  for (const file of files) archive.append(file.content, { name: file.path, date: ENTRY_DATE });
  await archive.finalize();
  await ended;
  return Buffer.concat(chunks);
}

/**
 * A GAME project's bundle for the engine, the same as the export_game MCP tool returns, or with
 * ?format=zip its files as a zip laid out as the engine's repository; 400 with the reasons when it is refused.
 */
export async function GET(request: NextRequest, { params }: Params) {
  try {
    const { id } = await params;
    const access = await verifyProjectAccess(id, getCurrentUserId(request));
    if (!access.authorized) return access.response;
    const bundle = await GameObjectsController.exportGame(id);
    if (request.nextUrl.searchParams.get("format") !== "zip") return NextResponse.json(bundle);
    return new Response(new Uint8Array(await zipOf(bundle.files)), {
      headers: { "Content-Type": "application/zip", "Content-Disposition": 'attachment; filename="bundle.zip"' },
    });
  } catch (error) {
    return gameObjectErrorResponse("GET /api/projects/[id]/game/export", error);
  }
}
