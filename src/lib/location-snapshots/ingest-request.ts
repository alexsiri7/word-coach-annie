import { NextRequest, NextResponse } from "next/server";
import { LocationSnapshotController } from "@/lib/controllers/location-snapshots";
import { MAX_IMAGE_BYTES } from "@/lib/location-images/process";
import { apiPath } from "@/lib/api-path";
import { SnapshotIngestFieldsSchema, SnapshotThingsSchema, type SnapshotThing } from "@/schemas/location-snapshots";

const MAX_THINGS_JSON_BYTES = 1024 * 1024;

function badRequest(error: string) {
  return NextResponse.json({ error }, { status: 400 });
}

function parseThingsField(value: FormDataEntryValue | null | undefined): { things: SnapshotThing[] } | { error: string } {
  if (typeof value !== "string") return { error: "things must be a JSON array" };
  if (Buffer.byteLength(value) > MAX_THINGS_JSON_BYTES) return { error: "things is larger than 1 MB" };
  let json: unknown;
  try {
    json = JSON.parse(value);
  } catch {
    return { error: "things must be a JSON array" };
  }
  const parsed = SnapshotThingsSchema.safeParse(json);
  if (!parsed.success) return { error: parsed.error.issues[0]?.message ?? "Invalid things" };
  return { things: parsed.data };
}

/**
 * Stores the game's screenshot posted as multipart/form-data (`file`, `build`, `takenAt`, `things`)
 * on the story object `storyObjectId`: a location's, or a model's. The same latest snapshot posted
 * again changes nothing and answers 200 instead of 201.
 */
export async function ingestSnapshot(request: NextRequest, storyObjectId: string, projectId: string): Promise<NextResponse> {
    const form = await request.formData().catch(() => null);
    const file = form?.get("file");
    if (!(file instanceof File)) return badRequest("Attach the screenshot as file");
    if (file.size > MAX_IMAGE_BYTES) {
      return NextResponse.json({ error: "Image is larger than 20 MB" }, { status: 413 });
    }
    const fields = SnapshotIngestFieldsSchema.safeParse({
      build: form?.get("build") ?? undefined,
      takenAt: form?.get("takenAt") ?? undefined,
    });
    if (!fields.success) return badRequest(fields.error.issues[0]?.message ?? "Invalid build or takenAt");
    const things = parseThingsField(form?.get("things"));
    if ("error" in things) return badRequest(things.error);

    const { created, snapshot } = await LocationSnapshotController.ingest(
      storyObjectId,
      projectId,
      Buffer.from(await file.arrayBuffer()),
      { ...fields.data, things: things.things },
    );
    return NextResponse.json(
      { created, snapshot: { ...snapshot, imageUrl: apiPath`/api/location-snapshots/${snapshot.id}/file` } },
      { status: created ? 201 : 200 },
    );
}
