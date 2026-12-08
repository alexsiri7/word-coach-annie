import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { clearModelIndexCache, fetchModelIndex, MODEL_INDEX_TTL_MS } from "@/lib/game/model-index";
import { lintGame } from "@/lib/game/lint";
import { GameObjectEntrySchema, type GameObjectEntry } from "@/schemas/game-objects";

const e = (kind: string, object: unknown): GameObjectEntry => GameObjectEntrySchema.parse({ kind, object });
const model = (id: string, kind: "scene" | "character" | "object", file: string, status = "final") =>
    e("model", { id, kind, file, artSpec: { prompt: "", notes: "", referenceImages: [] }, status });
const coOp = model("scene/co-op", "scene", "models/scenes/placeholder.glb", "placeholder");
const pub = model("scene/pub", "scene", "models/scenes/pub.glb");
const listing = (files: string[]) => vi.fn(async () => ({ ok: true, status: 200, json: async () => ({ files }) }) as unknown as Response);

describe("the game's list of model files", () => {
    beforeEach(() => {
        clearModelIndexCache();
        process.env.PUNLAND_MODEL_INDEX_URL = "https://game.example/models/index.json";
    });
    afterEach(() => {
        process.env.PUNLAND_MODEL_INDEX_URL = "off";
    });

    it("reports a model whose file the game does not ship yet, saying where and when it looked", async () => {
        const at = Date.UTC(2026, 11, 6, 14, 5);
        const index = await fetchModelIndex(listing(["models/scenes/pub.glb"]), () => at);
        const { errors, warnings } = lintGame([pub, coOp], { modelIndex: index });
        expect(errors.filter((f) => f.message.includes("not in the game")).map((f) => `${f.object.id} ${f.field}: ${f.message}`)).toEqual([
            "scene/co-op file: models/scenes/placeholder.glb is not in the game yet (checked https://game.example at 14:05 UTC)",
        ]);
        expect(warnings.some((f) => f.message.includes("not checked"))).toBe(false);
    });

    it("warns once, and errs on nothing, when the list cannot be read", async () => {
        const failing = vi.fn(async () => ({ ok: false, status: 503 }) as Response);
        const index = await fetchModelIndex(failing);
        const { errors, warnings } = lintGame([pub, coOp], { modelIndex: index });
        expect(errors.filter((f) => f.message.includes("not in the game"))).toEqual([]);
        expect(warnings.filter((f) => f.message.includes("not checked")).map((f) => f.message)).toEqual([
            "model files were not checked: the game's list at https://game.example could not be read (HTTP 503)",
        ]);
    });

    it("reads the list at most every few minutes", async () => {
        let now = 0;
        const fetcher = listing(["models/scenes/pub.glb"]);
        await fetchModelIndex(fetcher, () => now);
        now = MODEL_INDEX_TTL_MS - 1;
        await fetchModelIndex(fetcher, () => now);
        expect(fetcher).toHaveBeenCalledTimes(1);
        now = MODEL_INDEX_TTL_MS;
        await fetchModelIndex(fetcher, () => now);
        expect(fetcher).toHaveBeenCalledTimes(2);
    });

    it("refuses a list that is not one", async () => {
        const index = await fetchModelIndex(vi.fn(async () => ({ ok: true, status: 200, json: async () => ({ models: [] }) }) as unknown as Response));
        expect(index).toEqual({ unavailable: "no list of files", site: "https://game.example" });
    });

    it("is skipped when switched off", async () => {
        process.env.PUNLAND_MODEL_INDEX_URL = "off";
        const fetcher = listing([]);
        expect(await fetchModelIndex(fetcher)).toBeNull();
        expect(fetcher).not.toHaveBeenCalled();
    });

    it("parses optional per-model GLB node lists when present in models/index.json", async () => {
        const fetcher = vi.fn(async () => ({
            ok: true,
            status: 200,
            json: async () => ({
                files: ["models/scenes/pub.glb"],
                nodes: { "models/scenes/pub.glb": ["place_bar", "seat_stool-1", "leaf_front", "spawn_front"] },
            }),
        }) as unknown as Response);
        const index = await fetchModelIndex(fetcher);
        expect(index && "nodes" in index && index.nodes?.["models/scenes/pub.glb"]?.has("place_bar")).toBe(true);
        expect(index && "nodes" in index && index.nodes?.["models/scenes/pub.glb"]?.has("leaf_front")).toBe(true);
    });
});
