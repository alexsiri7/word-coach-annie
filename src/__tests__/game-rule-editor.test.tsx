// @vitest-environment jsdom
import { describe, it, expect, vi, afterEach } from "vitest";
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import {
    ConditionList, EffectList, ReactionList, parseFlagValue, refsFrom, type GameRefs, type Reaction,
} from "@/components/game-editor/rule-editor";
import type { Condition, Effect } from "@/schemas/game-objects";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const refs: GameRefs = {
    items: ["map", "guitar"], flags: ["door-open"], stats: ["followers"], acts: ["1"], goals: ["star", "own-song"], goalDepths: { star: 0, "own-song": 1 },
    rooms: ["pub", "street"], worlds: ["street"], characters: ["bartender"], movers: ["coach"],
};

let root: Root | null = null;
function render(node: React.ReactNode): HTMLDivElement {
    const container = document.createElement("div");
    document.body.appendChild(container);
    root = createRoot(container);
    act(() => root!.render(node));
    return container;
}
afterEach(() => {
    act(() => root?.unmount());
    root = null;
    document.body.innerHTML = "";
});

function pick(container: HTMLElement, label: string, value: string) {
    const select = container.querySelector<HTMLSelectElement>(`select[aria-label="${label}"]`);
    if (!select) throw new Error(`no select labelled ${label}`);
    act(() => {
        select.value = value;
        select.dispatchEvent(new Event("change", { bubbles: true }));
    });
}

function type(container: HTMLElement, label: string, value: string) {
    const input = container.querySelector<HTMLInputElement | HTMLTextAreaElement>(`input[aria-label="${label}"], textarea[aria-label="${label}"]`);
    if (!input) throw new Error(`no input labelled ${label}`);
    const proto = input instanceof HTMLTextAreaElement ? HTMLTextAreaElement.prototype : HTMLInputElement.prototype;
    const setter = Object.getOwnPropertyDescriptor(proto, "value")!.set!;
    act(() => {
        setter.call(input, value);
        input.dispatchEvent(new Event("input", { bubbles: true }));
    });
}

describe("rule editor", () => {
    it("reads the refs from each kind's objects, goals from acts", () => {
        expect(refsFrom({ item: [{ id: "map" }], act: [{ id: "1", goals: [{ id: "g" }] }] })).toMatchObject({
            items: ["map"], acts: ["1"], goals: ["g"], rooms: [],
        });
    });

    it("reads nested goals, each after its parent, with how deep it is", () => {
        const act = { id: "1", goals: [{ id: "star", goals: [{ id: "crows", goals: [{ id: "crow-1" }] }] }, { id: "home" }] };
        expect(refsFrom({ act: [act] })).toMatchObject({
            goals: ["star", "crows", "crow-1", "home"], goalDepths: { star: 0, crows: 1, "crow-1": 2, home: 0 },
        });
    });

    it("lists goals indented under their parents for addGoal and shown", () => {
        const onEffect = vi.fn();
        const c = render(<EffectList value={[{ addGoal: "own-song" }]} refs={refs} onChange={onEffect} />);
        const options = [...c.querySelectorAll<HTMLOptionElement>('select[aria-label="Effect 1: addGoal"] option')].map((o) => o.textContent);
        expect(options).toEqual(["star", "\u00a0\u00a0\u00a0own-song"]);
        pick(c, "Effect 1: addGoal", "star");
        expect(onEffect).toHaveBeenLastCalledWith([{ addGoal: "star" }]);
        act(() => root?.unmount());
        const onCondition = vi.fn();
        const d = render(<ConditionList value={[{ has: "map" }]} refs={refs} onChange={onCondition} />);
        pick(d, "Condition 1: kind", "shown");
        expect(onCondition).toHaveBeenLastCalledWith([{ shown: "star" }]);
    });

    it("lists the entity hotspots of rooms as what a move can move", () => {
        const room = { id: "station", hotspots: [{ id: "coach", target: { entity: "coach", at: { x: 1, y: 2 } } }, { id: "board", target: { node: "board" } }] };
        expect(refsFrom({ room: [room] }).movers).toEqual(["coach"]);
    });

    it("authors a move: who, an off-screen start, and where to", () => {
        const onChange = vi.fn();
        const c = render(<EffectList value={[{ move: "coach", to: { x: 300, y: 541 } }]} refs={refs} onChange={onChange} />);
        type(c, "Effect 1: to x", "1700");
        expect(onChange).toHaveBeenLastCalledWith([{ move: "coach", to: { x: 1700, y: 541 } }]);
        const from = c.querySelector<HTMLInputElement>('input[aria-label="Effect 1: comes in from: choose a point"]')!;
        act(() => from.click());
        expect(onChange).toHaveBeenLastCalledWith([{ move: "coach", to: { x: 300, y: 541 }, from: { x: -300, y: 541 } }]);
        pick(c, "Effect 1: who moves", "");
        expect(onChange).toHaveBeenLastCalledWith([{ move: "player", to: { x: 300, y: 541 } }]);
    });

    it("types flag values as the author writes them", () => {
        expect([parseFlagValue("true"), parseFlagValue("false"), parseFlagValue("3"), parseFlagValue("open")]).toEqual([true, false, 3, "open"]);
    });

    it("changes an effect's kind to one with the game's first matching id", () => {
        const onChange = vi.fn();
        const c = render(<EffectList value={[{ say: "Hi" }]} refs={refs} onChange={onChange} />);
        pick(c, "Effect 1: kind", "goTo");
        expect(onChange).toHaveBeenCalledWith([{ goTo: "pub" }]);
    });

    it("edits a said line and its speaker", () => {
        const onChange = vi.fn();
        const c = render(<EffectList value={[{ say: "Hi" }]} refs={refs} onChange={onChange} />);
        type(c, "Effect 1: line", "Hello");
        expect(onChange).toHaveBeenLastCalledWith([{ say: "Hello" }]);
        pick(c, "Effect 1: speaker", "bartender");
        expect(onChange).toHaveBeenLastCalledWith([{ say: "Hi", by: "bartender" }]);
    });

    it("keeps an id the game lacks, marked missing", () => {
        const c = render(<EffectList value={[{ give: "ghost" } as Effect]} refs={refs} onChange={() => {}} />);
        const select = c.querySelector<HTMLSelectElement>('select[aria-label="Effect 1: give"]')!;
        expect(select.value).toBe("ghost");
        expect(select.textContent).toContain("ghost (missing)");
    });

    it("nests a NOT condition", () => {
        const onChange = vi.fn();
        const c = render(<ConditionList value={[{ has: "map" }]} refs={refs} onChange={onChange} />);
        pick(c, "Condition 1: kind", "not");
        expect(onChange).toHaveBeenLastCalledWith([{ not: { has: "map" } }]);
    });

    it("adds, moves and removes conditions", () => {
        let value: Condition[] = [{ has: "map" }, { act: "1" }];
        const onChange = vi.fn((v: Condition[]) => { value = v; });
        const c = render(<ConditionList value={value} refs={refs} onChange={onChange} />);
        act(() => c.querySelector<HTMLButtonElement>('button[aria-label="Move condition 2 up"]')!.click());
        expect(value).toEqual([{ act: "1" }, { has: "map" }]);
        act(() => c.querySelector<HTMLButtonElement>('button[aria-label="Remove condition 1"]')!.click());
        expect(onChange).toHaveBeenLastCalledWith([{ act: "1" }]);
    });

    it("adds a 100 ms wait below an effect, and gives each row a grip to drag it by", () => {
        let value: Effect[] = [{ say: "One." }, { say: "Two." }];
        const onChange = vi.fn((v: Effect[]) => { value = v; });
        const c = render(<EffectList value={value} refs={refs} onChange={onChange} />);
        act(() => c.querySelector<HTMLButtonElement>('button[aria-label="Add effect below 1"]')!.click());
        expect(value).toEqual([{ say: "One." }, { wait: 100 }, { say: "Two." }]);
        expect(c.querySelector('button[aria-label="Drag effect 2"]')).not.toBeNull();
    });

    it("authors a zoom on one of the rooms' hotspots, and a zoom out", () => {
        let value: Effect[] = [{ wait: 100 }];
        const onChange = vi.fn((v: Effect[]) => { value = v; });
        const withHotspots = { ...refs, hotspots: ["fame", "door"] };
        const c = render(<EffectList value={value} refs={withHotspots} onChange={onChange} />);
        pick(c, "Effect 1: kind", "zoom");
        expect(value).toEqual([{ zoom: "fame" }]);
        act(() => root!.render(<EffectList value={value} refs={withHotspots} onChange={onChange} />));
        pick(c, "Effect 1: hotspot", "door");
        expect(value).toEqual([{ zoom: "door" }]);
        act(() => root!.render(<EffectList value={value} refs={withHotspots} onChange={onChange} />));
        pick(c, "Effect 1: kind", "zoomOut");
        expect(value).toEqual([{ zoomOut: true }]);
    });

    it("drops an empty when from a reaction", () => {
        const onChange = vi.fn();
        const reactions: Reaction[] = [{ when: [{ has: "map" }], effects: [] }];
        const c = render(<ReactionList value={reactions} refs={refs} onChange={onChange} />);
        act(() => c.querySelector<HTMLButtonElement>('button[aria-label="Remove condition 1"]')!.click());
        expect(onChange).toHaveBeenLastCalledWith([{ effects: [] }]);
    });
});
