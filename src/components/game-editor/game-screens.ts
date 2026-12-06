import { BookOpen, Clapperboard, DoorOpen, Gamepad2, MessagesSquare, Puzzle as PuzzleIcon } from "lucide-react";
import { editorHref, type EditorTarget } from "@/lib/game/editor-href";

/** A game's screens: each game editor, and the story. */
export type GameScreenKey = "objects" | "rooms" | "cutscenes" | "puzzles" | "conversations" | "story";

export interface GameScreen {
    key: GameScreenKey;
    /** The editor's list; the story has no editor target. */
    target: EditorTarget | null;
    name: string;
    description: string;
    icon: typeof Gamepad2;
}

/**
 * The game's screens, in the order the game screens' bar and the landing's tiles show them (issue
 * 1817): one list, so the landing and the bar always link the same places.
 */
export const GAME_SCREENS: readonly GameScreen[] = [
    { key: "objects", target: { kind: "item" }, name: "Game objects", description: "Items, characters, props, flags, stats, acts, worlds and models.", icon: Gamepad2 },
    { key: "rooms", target: { kind: "room" }, name: "Rooms", description: "Floors, hotspots and exits, drawn over the game's own screenshots.", icon: DoorOpen },
    { key: "cutscenes", target: { kind: "cutscene" }, name: "Cutscenes", description: "Each room's opening scene and each character's goal reaction, as a screenplay.", icon: Clapperboard },
    { key: "puzzles", target: { kind: "puzzle" }, name: "Puzzle chart", description: "How the puzzles depend on each other, from the first to the last.", icon: PuzzleIcon },
    { key: "conversations", target: { kind: "conversation" }, name: "Conversations", description: "What each character improvises, and the goal of the talk.", icon: MessagesSquare },
    { key: "story", target: null, name: "Story", description: "The outline's acts, chapters and scenes with their prose, and the story bible.", icon: BookOpen },
];

/** Where a screen is. */
export function screenHref(projectId: string, screen: GameScreen): string {
    return screen.target ? editorHref(projectId, screen.target) : `/project/${projectId}?view=story`;
}
