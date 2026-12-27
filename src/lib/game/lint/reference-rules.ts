import { gameIdOf } from "@/lib/game/bundle";
import type { GameAnalysis, Rule } from "@/lib/game/lint/analysis";
import type { Report } from "@/lib/game/lint/finding";
import { checkedAt } from "@/lib/game/model-index";
import { modelFileProblem } from "@/lib/game/punland/domain";
import { linksOf, modelKindMatches, modelKindText, modelLinksOf, referenceFound, referenceKindText, referencesOf, type Reference } from "@/lib/game/references";

/**
 * What the engine takes as a game's or a sheet's id (punland frontend/src/content/manifest.ts
 * GAME_ID and GAME_ID_MAX, backend/src/punland_api/bundles.py SHEET_FILE), and the most its
 * backend's conversation key "<game>/<character>" holds (punland_api/saves.py, the width of the
 * conversations table's character column).
 */
const ENGINE_ID = /^[a-z0-9][a-z0-9-]*$/;
const GAME_ID_MAX = 40;
const SAVE_KEY_MAX = 40;

/**
 * A room's id is its file's name in the bundle (punland content/validate.ts ROOM_FILE), which the
 * engine fetches as a URL: # and ? would end its path, a host decodes a % escape in it, and the URL
 * parser drops every tab and line break.
 */
const isFileName = (id: string) => !/[/\\#?%\t\n\r]/.test(id) && id !== "." && id !== "..";

/** Everything an object names exists, and the game has settings. */
function references({ entries, game, has }: GameAnalysis, { error, add }: Report) {
    if (!game) {
        add({ severity: "error", message: "The game has no settings: a start room, start items and a protagonist", object: { kind: "game", id: "game" }, field: "" });
    }
    for (const entry of entries) {
        const refs: Reference[] = [...referencesOf(entry), ...linksOf(entry)];
        // A hotspot's entity is a character or a prop: linksOf names both, one is enough.
        const entityPaths = new Set<string>();
        for (const ref of refs) {
            const key = JSON.stringify(ref.path);
            const isEntity = ref.path.includes("entity");
            if (isEntity) {
                if (entityPaths.has(key)) continue;
                entityPaths.add(key);
                if (has("character", ref.id) || has("object", ref.id)) continue;
                error(entry, ref.path, `no character or prop "${ref.id}" exists`);
                continue;
            }
            if (!referenceFound(ref, has)) error(entry, ref.path, `no ${referenceKindText(ref)} "${ref.id}" exists`);
        }
    }
}

/** Models of the wrong kind. A save refuses one, but a model can change kind after: an item's picture is an object model. */
function modelKindsMatch({ entries }: GameAnalysis, { error }: Report) {
    const modelKinds = new Map(entries.flatMap((e) => (e.kind === "model" ? [[e.object.id, e.object.kind] as const] : [])));
    for (const entry of entries) {
        for (const use of modelLinksOf(entry)) {
            const kind = modelKinds.get(use.id);
            if (kind !== undefined && !modelKindMatches(use, kind)) {
                error(entry, use.path, `model "${use.id}" is a ${kind} model, not a ${modelKindText(use)} model`);
            }
        }
    }
}

/** Ids the engine finds files by. */
function engineIds({ entries, rooms, game, talkers }: GameAnalysis, { error }: Report) {
    if (game) {
        const { name } = game.object;
        const gameId = gameIdOf(name);
        if (gameId === "") {
            error(game, ["name"], `the game's name "${name}" needs a letter or a digit: the engine names the game after it`);
        } else if (gameId.length > GAME_ID_MAX) {
            error(game, ["name"], `the game's name "${name}" is too long: the engine names the game "${gameId}", ${gameId.length} characters, and takes at most ${GAME_ID_MAX}`);
        }
        for (const character of entries) {
            if (character.kind !== "character" || !talkers.has(character.object.id)) continue;
            const { id } = character.object;
            const key = `${gameId}/${id}`;
            if (!ENGINE_ID.test(id)) {
                error(character, [], `character "${id}" has an improvised conversation, and the engine reads a character's sheet only for an id of lowercase letters, digits and dashes`);
            } else if (gameId !== "" && key.length > SAVE_KEY_MAX) {
                error(character, [], `the engine saves the conversation with character "${id}" as "${key}", ${key.length} characters, and takes at most ${SAVE_KEY_MAX}: shorten the game's name or the character's id`);
            }
        }
    }
    for (const room of rooms) {
        if (!isFileName(room.object.id)) {
            error(room, [], `the id of room "${room.object.id}" names its file in the bundle, so it cannot hold / \\ # ? %, a tab or a line break, or be . or ..`);
        }
    }
}

/** Model files: each where the game looks for it, among those it ships, and final. */
function modelFilesShipped({ entries, game, modelIndex }: GameAnalysis, { error, warn }: Report) {
    for (const entry of entries) {
        if (entry.kind !== "model") continue;
        // The asset contract's location rule, the game's own (Punland domain/modelfile.ts): the
        // file the id gives the model, or its kind's stand-in while not final; never another's.
        const { id, kind, file, status } = entry.object;
        const problem = modelFileProblem({ id, kind, file, placeholder: status !== "final" });
        if (problem) error(entry, ["file"], `model "${id}": the file ${problem}`);
        // Files the game does not have yet: the game refuses the content until it ships them.
        else if (modelIndex && "files" in modelIndex && !modelIndex.files.has(file)) {
            error(entry, ["file"], `${file} is not in the game yet (checked ${modelIndex.site} at ${checkedAt(modelIndex.at)})`);
        }
        if (status !== "final") warn(entry, ["status"], `model "${id}" is still ${status}`);
    }
    if (modelIndex && "unavailable" in modelIndex) {
        const first = entries.find((e) => e.kind === "model") ?? game;
        if (first) warn(first, [], `model files were not checked: the game's list at ${modelIndex.site} could not be read (${modelIndex.unavailable})`);
    }
}

export const referenceRules: Rule[] = [references, modelKindsMatch, engineIds, modelFilesShipped];
