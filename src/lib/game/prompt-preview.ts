/**
 * Pure state, facts, deal-state, and save helpers for the character prompt preview (#1874).
 * Uses Punland's own pinned engine modules from `punland-prompt/` so the preview never drifts
 * from what the game sends to the backend.
 */

import { readContent, type ContentIssue } from "@/lib/game/punland-prompt/content/validate";
import {
    allHold,
    DEAL_REVEAL_PREFIX,
    dealState,
    firedKey,
    fromSave,
    gameFacts,
    isSaveGame,
    newGame,
    promptPlan,
    rankingsOf,
    type Condition as PunlandCondition,
    type Content,
    type DealState,
    type GameFacts,
    type GameState,
    type SaveGame,
} from "@/lib/game/punland-prompt/domain";
import {
    answers,
    apply,
    bandStatusOf,
    closedQuestions,
    helpsHere,
    helpsWith,
    isPresent,
    meeting,
    openGoals,
    openQuestions,
} from "@/lib/game/punland-prompt/rules";
import type { Condition } from "@/schemas/game-objects";

export interface ExportFile {
    path: string;
    content: string;
}

export interface StatePick {
    act: string;
    conditions: Condition[];
    /** Deal ids marked as Asked (`stated`). */
    asked: string[];
    /** Deal ids marked as Given (`done`). */
    given: string[];
    save?: SaveGame | null;
}

export interface PreviewDeal {
    id: string;
    asks: string;
    state: DealState;
}

export interface NamedSave {
    label: string;
    save: SaveGame;
}

export type ReadSaveResult = { saves: NamedSave[] } | { problem: string };

/** Parses exported bundle files into Punland's validated `Content` with sheets loaded. */
export function previewContent(files: readonly ExportFile[]): { content: Content | null; issues: ContentIssue[] } {
    const record: Record<string, unknown> = {};
    for (const file of files) {
        record[file.path] = JSON.parse(file.content);
    }
    return readContent(record, { withSheets: true });
}

/** Builds the `GameState` for a character preview from `picked`, or explains why it cannot hold. */
export function previewState(
    content: Content,
    character: string,
    picked: StatePick,
): { state: GameState } | { problem: string } {
    let state: GameState = {
        ...(picked.save ? fromSave(picked.save, content) : newGame(content, 1)),
        talking: character,
    };

    const when: PunlandCondition[] = [
        ...(picked.act ? [{ act: picked.act } as PunlandCondition] : []),
        ...(picked.conditions as unknown as PunlandCondition[]),
    ];
    state = meeting(content, state, when);

    if (!picked.save) {
        const placedRoom = Object.entries(content.rooms).find(([, room]) =>
            room.hotspots.some(
                (hotspot) =>
                    "entity" in hotspot.target &&
                    hotspot.target.entity === character &&
                    isPresent(content, state, hotspot),
            ),
        )?.[0];
        if (placedRoom) state = { ...state, room: placedRoom };
    }

    const world = Object.hasOwn(content.rooms, state.room) ? content.rooms[state.room]!.world : null;
    if (!allHold(content, state, when, world)) {
        return { problem: "these conditions can't all hold at once" };
    }

    for (const dealId of picked.asked) {
        const key = firedKey(character, dealId);
        const next = apply(content, state, {
            type: "trigger",
            character,
            trigger: `${DEAL_REVEAL_PREFIX}${dealId}`,
        }).state;
        if (next !== state) {
            state = next;
        } else if (!(state.stated ?? []).includes(key)) {
            state = { ...state, stated: [...(state.stated ?? []), key] };
        }
    }

    const deals = content.characters[character]?.deals ?? [];
    for (const dealId of picked.given) {
        const deal = deals.find((d) => d.id === dealId);
        if (deal?.reaches) {
            state = meeting(content, state, [{ goal: deal.reaches }]);
        }
        const key = firedKey(character, dealId);
        if (!state.fired.includes(key)) {
            state = { ...state, fired: [...state.fired, key] };
        }
    }

    return { state };
}

/** Computes the `GameFacts` and `PromptPlan` Punland's dialogue UI sends to the backend. */
export function previewFacts(
    content: Content,
    state: GameState,
    character: string,
): { facts: GameFacts } | { problem: string } {
    const objectives = {
        open: openGoals(content, state),
        helps: helpsWith(content, state, character),
        here: helpsHere(content, state),
        character,
    };
    const bandStatus =
        character === "bartender" || character === "shop-owner" ? bandStatusOf(content, state) : undefined;
    const moodOf = bandStatus
        ? (id: string) => {
              const found = bandStatus.members.find((m) => m.character === id);
              const dislikes = (content.characters[id]?.personality?.dislikes ?? [])
                  .filter((other) => other !== id && state.band.some((m) => m.character === other))
                  .map((other) => content.characters[other]?.name ?? other);
              return {
                  mood: found?.mood ?? ("happy" as const),
                  reasons: found?.reasons ?? [],
                  dislikesInBand: dislikes,
                  neglected: found?.neglected ?? false,
              };
          }
        : undefined;
    const facts = gameFacts(
        content,
        state,
        openQuestions(content, state).map((q) => q.id),
        closedQuestions(content, state).map((q) => q.id),
        objectives,
        rankingsOf(content, state),
        moodOf,
    );
    const plan = promptPlan(content, state, character, facts, answers(content, state, character));
    if (!plan) return { problem: "This character has no improvised conversation." };
    return { facts: { ...facts, plan } };
}

/** Returns each of `character`'s deals with its engine-derived state in `state`. */
export function previewDeals(content: Content, state: GameState, character: string): PreviewDeal[] {
    const deals = content.characters[character]?.deals ?? [];
    return deals.map((deal) => ({
        id: deal.id,
        asks: deal.asks,
        state: dealState(content, state, character, deal),
    }));
}

function saveLabel(save: SaveGame, prefix?: string): string {
    const parts = [prefix, save.act ? `act ${save.act}` : undefined, save.room, save.savedAt].filter(Boolean);
    return parts.join(" · ");
}

/** Parses pasted or uploaded JSON as a `SaveGame` or Punland "Download my data" export. */
export function readSave(text: string): ReadSaveResult {
    let parsed: unknown;
    try {
        parsed = JSON.parse(text);
    } catch {
        return { problem: "Not valid JSON." };
    }
    if (isSaveGame(parsed)) {
        return { saves: [{ label: saveLabel(parsed), save: parsed }] };
    }
    if (
        typeof parsed === "object" &&
        parsed !== null &&
        "saves" in parsed &&
        Array.isArray((parsed as { saves: unknown }).saves)
    ) {
        const rawSaves = (parsed as { saves: unknown[] }).saves;
        const found: NamedSave[] = [];
        for (const entry of rawSaves) {
            if (isSaveGame(entry)) {
                found.push({ label: saveLabel(entry), save: entry });
                continue;
            }
            if (typeof entry === "object" && entry !== null && "game" in entry) {
                const meta = entry as { game: unknown; name?: unknown; slot?: unknown };
                if (isSaveGame(meta.game)) {
                    const name =
                        typeof meta.name === "string"
                            ? meta.name
                            : typeof meta.slot === "string"
                              ? meta.slot
                              : undefined;
                    found.push({ label: saveLabel(meta.game, name), save: meta.game });
                }
            }
        }
        if (found.length === 0) return { problem: "No saves found in this file." };
        return { saves: found };
    }
    return { problem: "Not a Punland save (punland.save.v1) or Download my data file." };
}
