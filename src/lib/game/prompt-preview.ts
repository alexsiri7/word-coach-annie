/**
 * Pure state, facts, deal-state, and save helpers for the character prompt preview (#1874).
 * Uses Punland's own pinned engine modules from `punland-prompt/` so the preview never drifts
 * from what the game sends to the backend.
 */

import { readContent, type ContentIssue } from "@/lib/game/punland-prompt/content/validate";
import {
    allHold,
    DEAL_GIVE_PREFIX,
    DEAL_REVEAL_PREFIX,
    dealState,
    firedKey,
    fromSave,
    gameFacts,
    isSaveGame,
    newGame,
    promptPlan,
    rankingsOf,
    type CharacterId,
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
import { matchedHintTopics } from "@/lib/game/punland-prompt/domain";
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

const MAX_CUE_TICKS = 100;

/** Advances `tick` while a cutscene `cue` is active so pending effects run to completion. */
function drainCue(content: Content, initial: GameState): GameState {
    let current = initial;
    for (let i = 0; i < MAX_CUE_TICKS && current.cue; i++) {
        const dtMs = Number.isFinite(current.cue.ms) ? Math.max(0, current.cue.ms) : 0;
        const next = apply(content, current, { type: "tick", dtMs }).state;
        if (next === current) break;
        current = next;
    }
    return current;
}

function collectTakenItems(before: GameState, after: GameState, taken: Set<string>): void {
    const carried = new Set(after.inventory.carried);
    for (const item of before.inventory.carried) {
        if (!carried.has(item)) taken.add(item);
    }
}

function stripTakenItemCondition(condition: PunlandCondition, taken: ReadonlySet<string>): PunlandCondition | null {
    if ("has" in condition && taken.has(condition.has)) return null;
    if ("wearing" in condition && taken.has(condition.wearing)) return null;
    if ("any" in condition) {
        const kept = condition.any
            .map((inner) => stripTakenItemCondition(inner, taken))
            .filter((inner): inner is PunlandCondition => inner !== null);
        return kept.length < condition.any.length ? null : condition;
    }
    return condition;
}

function withoutTakenItems(conditions: readonly PunlandCondition[], taken: ReadonlySet<string>): PunlandCondition[] {
    if (taken.size === 0) return [...conditions];
    return conditions
        .map((c) => stripTakenItemCondition(c, taken))
        .filter((c): c is PunlandCondition => c !== null);
}

function runDealTrigger(
    content: Content,
    state: GameState,
    character: string,
    trigger: string,
    takenItems: Set<string>,
    choice?: string,
): { state: GameState; ran: boolean } {
    const next = apply(content, state, {
        type: "trigger",
        character,
        trigger,
        ...(choice !== undefined && { choice }),
    }).state;
    if (next === state) return { state, ran: false };
    const drained = drainCue(content, next);
    collectTakenItems(state, drained, takenItems);
    return {
        state: drained.talking === character ? drained : { ...drained, talking: character },
        ran: true,
    };
}

/** Builds the `GameState` for a character preview from `picked`, or explains why it cannot hold. */
export function previewState(
    content: Content,
    character: string,
    picked: StatePick,
): { state: GameState } | { problem: string } {
    let state: GameState = picked.save ? fromSave(picked.save, content) : newGame(content, 1);

    const when: PunlandCondition[] = [
        ...(picked.act ? [{ act: picked.act } as PunlandCondition] : []),
        ...(picked.conditions as unknown as PunlandCondition[]),
    ];
    state = meeting(content, state, when);

    if (!picked.save) {
        const presentRooms = Object.entries(content.rooms).filter(([, room]) =>
            room.hotspots.some(
                (hotspot) =>
                    "entity" in hotspot.target &&
                    hotspot.target.entity === character &&
                    isPresent(content, state, hotspot),
            ),
        );
        const placedRoom =
            presentRooms.find(([, room]) => allHold(content, state, when, room.world))?.[0] ??
            presentRooms[0]?.[0];
        if (placedRoom) state = { ...state, room: placedRoom };
    }

    const world = Object.hasOwn(content.rooms, state.room) ? content.rooms[state.room]!.world : null;
    if (!allHold(content, state, when, world)) {
        return { problem: "these conditions can't all hold at once" };
    }

    // Open the conversation with the engine's own `talk` command so `talked` / `met` match play.
    state = drainCue(content, apply(content, state, { type: "begin", talk: character as CharacterId }).state);
    if (state.talking !== character) {
        state = { ...state, talking: character };
    }

    const takenItems = new Set<string>();
    for (const dealId of picked.asked) {
        const res = runDealTrigger(content, state, character, `${DEAL_REVEAL_PREFIX}${dealId}`, takenItems);
        if (res.ran) {
            state = res.state;
        } else {
            const key = firedKey(character, dealId);
            if (!(state.stated ?? []).includes(key)) {
                state = { ...state, stated: [...(state.stated ?? []), key] };
            }
        }
    }

    const char = content.characters[character];
    const deals = char?.deals ?? [];
    const givenGoals: PunlandCondition[] = [];
    for (const dealId of picked.given) {
        const deal = deals.find((d) => d.id === dealId);
        if (deal && dealState(content, state, character, deal) === "ready") {
            const choice = deal.choose?.from === "plays" ? char?.plays?.[0]?.instrument : undefined;
            const res = runDealTrigger(content, state, character, `${DEAL_GIVE_PREFIX}${dealId}`, takenItems, choice);
            if (res.ran) {
                state = res.state;
                continue;
            }
        }
        if (deal?.reaches) {
            givenGoals.push({ goal: deal.reaches } as PunlandCondition);
        }
        const key = firedKey(character, dealId);
        if (!state.fired.includes(key)) {
            state = { ...state, fired: [...state.fired, key] };
        }
    }

    const remainingWhen = withoutTakenItems(when, takenItems);
    if (givenGoals.length > 0) {
        state = meeting(content, state, [{ act: state.act } as PunlandCondition, ...remainingWhen, ...givenGoals]);
    }

    const finalWorld = Object.hasOwn(content.rooms, state.room) ? content.rooms[state.room]!.world : null;
    if (
        (picked.asked.length > 0 || picked.given.length > 0) &&
        !allHold(content, state, [...remainingWhen, ...givenGoals], finalWorld)
    ) {
        return { problem: "these conditions can't all hold at once" };
    }

    return { state };
}

/** Computes the `GameFacts` and `PromptPlan` Punland's dialogue UI sends to the backend. */
export function previewFacts(
    content: Content,
    state: GameState,
    character: string,
    reply = "",
): { facts: GameFacts } | { problem: string } {
    let current = state;
    if (content.characters[character]?.givesHints === true && reply.trim()) {
        for (const target of matchedHintTopics(content, current, reply)) {
            current = apply(content, current, { type: "askHint", character, target }).state;
        }
    }
    const objectives = {
        open: openGoals(content, current),
        helps: helpsWith(content, current, character),
        here: helpsHere(content, current),
        character,
    };
    const bandStatus =
        character === "bartender" || character === "shop-owner" ? bandStatusOf(content, current) : undefined;
    const moodOf = bandStatus
        ? (id: string) => {
              const found = bandStatus.members.find((m) => m.character === id);
              const dislikes = (content.characters[id]?.personality?.dislikes ?? [])
                  .filter((other) => other !== id && current.band.some((m) => m.character === other))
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
        current,
        openQuestions(content, current).map((q) => q.id),
        closedQuestions(content, current).map((q) => q.id),
        objectives,
        rankingsOf(content, current),
        moodOf,
    );
    const plan = promptPlan(content, current, character, facts, answers(content, current, character));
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
                const meta = entry as { game: unknown; site?: unknown; slot?: unknown };
                if (isSaveGame(meta.game)) {
                    const site = typeof meta.site === "string" && meta.site.trim() ? meta.site.trim() : undefined;
                    const slot =
                        typeof meta.slot === "number" && Number.isInteger(meta.slot) ? `slot ${meta.slot}` : undefined;
                    const prefix = [site, slot].filter(Boolean).join(" ") || undefined;
                    found.push({ label: saveLabel(meta.game, prefix), save: meta.game });
                }
            }
        }
        if (found.length === 0) return { problem: "No saves found in this file." };
        return { saves: found };
    }
    return { problem: "Not a Punland save (punland.save.v1) or Download my data file." };
}
