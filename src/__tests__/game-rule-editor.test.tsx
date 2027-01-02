// @vitest-environment jsdom
import { describe, it, expect, vi, afterEach } from "vitest";
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import {
    ConditionList, EffectList, ReactionList, parseFlagValue, refsFrom, type GameRefs, type Reaction,
} from "@/components/game-editor/rule-editor";
import type { Condition, DialogueNode, Effect, Hotspot, Room } from "@/schemas/game-objects";
import { EditorLinkProvider } from "@/components/game-editor/editor-link";
import { HotspotFields, RoomFields } from "@/components/room-editor/room-panel";
import { NodePanel } from "@/components/conversation-editor/node-panel";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const refs: GameRefs = {
    items: ["map", "guitar"], flags: ["door-open"], stats: ["followers"], acts: ["1"], goals: ["star", "own-song"], goalDepths: { star: 0, "own-song": 1 },
    rooms: ["pub", "street"], worlds: ["street"], characters: ["bartender"], objects: ["guitar", "electric-guitar"], conversations: ["bartender-talk"], questions: [], knowledge: [], rankings: ["charts"], rankingEntries: { charts: ["paws", "dog"] }, instruments: ["guitar", "drums"], characterInstruments: { bartender: ["drums"] }, movers: ["coach"],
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

    // Punland #483/#490 (schema 1.36): putting on and taking off a carried item, and whether it is worn.
    it("edits wear and takeOff effects and a wearing condition, each naming an item", () => {
        const onEffect = vi.fn();
        const c = render(<EffectList value={[{ say: "" }]} refs={refs} onChange={onEffect} />);
        pick(c, "Effect 1: kind", "wear");
        expect(onEffect).toHaveBeenLastCalledWith([{ wear: "map" }]);
        act(() => root?.unmount());
        const d = render(<EffectList value={[{ takeOff: "map" }]} refs={refs} onChange={onEffect} />);
        pick(d, "Effect 1: takeOff", "guitar");
        expect(onEffect).toHaveBeenLastCalledWith([{ takeOff: "guitar" }]);
        act(() => root?.unmount());
        const onCondition = vi.fn();
        const f = render(<ConditionList value={[{ has: "map" }]} refs={refs} onChange={onCondition} />);
        pick(f, "Condition 1: kind", "wearing");
        expect(onCondition).toHaveBeenLastCalledWith([{ wearing: "map" }]);
    });

    // Punland #514–#518 (schema 1.38–1.42): gestures, performing, seats, doors, a say's body language.
    it("edits gesture, perform, sit, stand, enter and exit effects, and a say's gesture and mood", () => {
        const onEffect = vi.fn();
        const withDoors = { ...refs, doors: ["front"], roomDoors: { pub: ["pub-door"] } };
        const c = render(<EffectList value={[{ say: "Hi", by: "bartender" }]} refs={withDoors} onChange={onEffect} />);
        pick(c, "Effect 1: mood", "smug");
        expect(onEffect).toHaveBeenLastCalledWith([{ say: "Hi", by: "bartender", mood: "smug" }]);
        pick(c, "Effect 1: gesture", "shrug");
        expect(onEffect).toHaveBeenLastCalledWith([{ say: "Hi", by: "bartender", gesture: "shrug" }]);
        for (const [kind, made] of [
            ["gesture", { gesture: "nod" }],
            ["perform", { perform: "strum" }],
            ["sit", { sit: "" }],
            ["stand", { stand: true }],
            ["enter", { enter: "coach", via: "front" }],
            ["exit", { exit: "coach", via: "front" }],
        ] as const) {
            pick(c, "Effect 1: kind", kind);
            expect(onEffect).toHaveBeenLastCalledWith([made]);
        }
        act(() => root?.unmount());
        const p = render(<EffectList value={[{ perform: "drum", by: "bartender" }]} refs={withDoors} onChange={onEffect} />);
        pick(p, "Effect 1: performs", "");
        expect(onEffect).toHaveBeenLastCalledWith([{ perform: null, by: "bartender" }]);
        act(() => root?.unmount());
        const g = render(<EffectList value={[{ goTo: "pub" }]} refs={withDoors} onChange={onEffect} />);
        pick(g, "Effect 1: through door", "pub-door");
        expect(onEffect).toHaveBeenLastCalledWith([{ goTo: "pub", via: "pub-door" }]);
    });

    // Punland #588 (schema 1.45): changing the state of a prop standing on a scene place.
    it("edits a propState effect's state and place", () => {
        const onEffect = vi.fn();
        const c = render(<EffectList value={[{ say: "" }]} refs={refs} onChange={onEffect} />);
        pick(c, "Effect 1: kind", "propState");
        expect(onEffect).toHaveBeenLastCalledWith([{ propState: "empty", at: "" }]);
        act(() => root?.unmount());
        const d = render(<EffectList value={[{ propState: "empty", at: "table-1" }]} refs={refs} onChange={onEffect} />);
        type(d, "Effect 1: state", "half");
        expect(onEffect).toHaveBeenLastCalledWith([{ propState: "half", at: "table-1" }]);
        type(d, "Effect 1: place", "hatch");
        expect(onEffect).toHaveBeenLastCalledWith([{ propState: "empty", at: "hatch" }]);
    });

    // Punland 1.56: optional state on a hold effect.
    it("edits a hold effect's optional prop state (schema 1.56)", () => {
        const onEffect = vi.fn();
        const c = render(<EffectList value={[{ hold: "guitar", by: "bartender" }]} refs={refs} onChange={onEffect} />);
        type(c, "Effect 1: state", "full");
        expect(onEffect).toHaveBeenLastCalledWith([{ hold: "guitar", by: "bartender", state: "full" }]);
        act(() => root?.unmount());
        const d = render(<EffectList value={[{ hold: "guitar", state: "full", by: "bartender" }]} refs={refs} onChange={onEffect} />);
        type(d, "Effect 1: state", "");
        expect(onEffect).toHaveBeenLastCalledWith([{ hold: "guitar", by: "bartender" }]);
    });

    it("gives a conversation's line a gesture and a mood, and takes them off again", () => {
        const onChange = vi.fn();
        const panel = (node: DialogueNode) => <NodePanel node={node} nodeIds={["hi"]} characterIds={["bartender"]} isEntry problems={[]} onChange={onChange} onRename={() => null} onSetEntry={() => {}} onDelete={() => {}} />;
        const c = render(panel({ id: "hi", type: "line", speaker: "bartender", text: "Evening.", next: null }));
        pick(c, "Line gesture", "wave");
        expect(onChange).toHaveBeenLastCalledWith({ id: "hi", type: "line", speaker: "bartender", text: "Evening.", next: null, gesture: "wave" });
        act(() => root?.unmount());
        const d = render(panel({ id: "hi", type: "line", speaker: "bartender", text: "Evening.", next: null, mood: "bored" }));
        pick(d, "Line mood", "");
        expect(onChange).toHaveBeenLastCalledWith({ id: "hi", type: "line", speaker: "bartender", text: "Evening.", next: null });
    });

    // Issue #1871 / #1897 (Punland 1.43 & 1.53): talked condition, any nested condition list, and act-aware improv sheet fields.
    it("edits talked (character picker) and any (nested condition list)", () => {
        const onCondition = vi.fn();
        const c = render(<ConditionList value={[{ has: "map" }]} refs={refs} onChange={onCondition} />);
        pick(c, "Condition 1: kind", "talked");
        expect(onCondition).toHaveBeenLastCalledWith([{ talked: "bartender" }]);

        pick(c, "Condition 1: kind", "any");
        expect(onCondition).toHaveBeenLastCalledWith([{ any: [{ has: "map" }] }]);
        act(() => root?.unmount());

        const nested = render(<ConditionList value={[{ any: [{ has: "map" }] }]} refs={refs} onChange={onCondition} />);
        const addBtn = [...nested.querySelectorAll("button")].find((b) => b.textContent?.includes("Add condition 1 option"))!;
        act(() => addBtn.click());
        expect(onCondition).toHaveBeenLastCalledWith([{ any: [{ has: "map" }, { has: "map" }] }]);
    });

    it("edits improv node situation, knows and mustNotReveal lists with optional when, and omits legacy goal", () => {
        const onChange = vi.fn();
        const improv: DialogueNode = {
            id: "improv",
            type: "improv",
            persona: "Dry crow.",
            situation: [{ text: "Behind the bar." }],
            knows: [{ text: "Everyone in town." }],
            mustNotReveal: [],
            brief: [],
            mustSay: [],
            escalation: [],
            outcomes: [],
            canned: "Busy.",
            turnLimit: 8,
        };
        const c = render(
            <NodePanel
                node={improv}
                nodeIds={["improv"]}
                characterIds={["bartender"]}
                refs={refs}
                isEntry
                problems={[]}
                onChange={onChange}
                onRename={() => null}
                onSetEntry={() => {}}
                onDelete={() => {}}
            />,
        );
        expect(c.textContent).not.toContain("Goal");
        type(c, "Situation 1", "On stage.");
        expect(onChange).toHaveBeenLastCalledWith({ ...improv, situation: [{ text: "On stage." }] });
        const addMustNot = c.querySelector<HTMLButtonElement>('button[aria-label="Add must not reveal"]')!;
        act(() => addMustNot.click());
        expect(onChange).toHaveBeenLastCalledWith({ ...improv, mustNotReveal: [{ text: "" }] });
    });

    it("reads each room's door hotspots", () => {
        const hotspots = [{ id: "front", door: true, target: { node: "front" } }, { id: "sign", target: { node: "sign" } }];
        expect(refsFrom({ room: [{ id: "pub", hotspots }] }).roomDoors).toEqual({ pub: ["front"] });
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

    it("authors a rank: a ranking's first entry, then another entry and a place", () => {
        const onChange = vi.fn();
        const c = render(<ConditionList value={[{ has: "map" }]} refs={refs} onChange={onChange} />);
        pick(c, "Condition 1: kind", "rank");
        expect(onChange).toHaveBeenLastCalledWith([{ rank: "charts", entry: "paws", atMost: 1 }]);

        const ranked = render(<ConditionList value={[{ rank: "charts", entry: "paws", atMost: 1 }]} refs={refs} onChange={onChange} />);
        pick(ranked, "Condition 1: entry", "dog");
        expect(onChange).toHaveBeenLastCalledWith([{ rank: "charts", entry: "dog", atMost: 1 }]);
        type(ranked, "Condition 1: top", "3");
        expect(onChange).toHaveBeenLastCalledWith([{ rank: "charts", entry: "paws", atMost: 3 }]);
    });

    it("authors the band's conditions: who is in it, what it has at what skill, and how big it is", () => {
        const onChange = vi.fn();
        const c = render(<ConditionList value={[{ has: "map" }]} refs={refs} onChange={onChange} />);
        pick(c, "Condition 1: kind", "inBand");
        expect(onChange).toHaveBeenLastCalledWith([{ inBand: "bartender" }]);
        pick(c, "Condition 1: kind", "bandHas");
        expect(onChange).toHaveBeenLastCalledWith([{ bandHas: "guitar" }]);
        pick(c, "Condition 1: kind", "bandSize");
        expect(onChange).toHaveBeenLastCalledWith([{ bandSize: { atLeast: 1 } }]);

        const has = render(<ConditionList value={[{ bandHas: "guitar" }]} refs={refs} onChange={onChange} />);
        pick(has, "Condition 1: bandHas", "drums");
        expect(onChange).toHaveBeenLastCalledWith([{ bandHas: "drums" }]);
        pick(has, "Condition 1: skill", "3");
        expect(onChange).toHaveBeenLastCalledWith([{ bandHas: "guitar", skill: 3 }]);

        const size = render(<ConditionList value={[{ bandSize: { atLeast: 2 } }]} refs={refs} onChange={onChange} />);
        expect(size.querySelector<HTMLInputElement>('input[aria-label="Condition 1: at least on"]')!.disabled).toBe(true);
        type(size, "Condition 1: at least", "3");
        expect(onChange).toHaveBeenLastCalledWith([{ bandSize: { atLeast: 3 } }]);
        act(() => size.querySelector<HTMLInputElement>('input[aria-label="Condition 1: at most on"]')!.click());
        expect(onChange).toHaveBeenLastCalledWith([{ bandSize: { atLeast: 2, atMost: 2 } }]);
    });

    it("authors a join on an instrument the character plays, and a leave", () => {
        let value: Effect[] = [{ wait: 100 }];
        const onChange = vi.fn((v: Effect[]) => { value = v; });
        const c = render(<EffectList value={value} refs={refs} onChange={onChange} />);
        pick(c, "Effect 1: kind", "join");
        expect(value).toEqual([{ join: "bartender", as: "drums" }]);
        act(() => root!.render(<EffectList value={value} refs={refs} onChange={onChange} />));
        expect([...c.querySelector<HTMLSelectElement>('select[aria-label="Effect 1: as"]')!.options].map((o) => o.value)).toEqual(["drums"]);
        pick(c, "Effect 1: kind", "leave");
        expect(value).toEqual([{ leave: "bartender" }]);
        act(() => root!.render(<EffectList value={value} refs={refs} onChange={onChange} />));
        pick(c, "Effect 1: kind", "recruitCard");
        expect(value).toEqual([{ recruitCard: "bartender" }]);
        act(() => root!.render(<EffectList value={value} refs={refs} onChange={onChange} />));
        pick(c, "Effect 1: kind", "showArticle");
        expect(value).toEqual([{ showArticle: true }]);
        act(() => root!.render(<EffectList value={value} refs={refs} onChange={onChange} />));
        pick(c, "Effect 1: kind", "arrangeComplaints");
        expect(value).toEqual([{ arrangeComplaints: true }]);
        act(() => root!.render(<EffectList value={value} refs={refs} onChange={onChange} />));
        pick(c, "Effect 1: kind", "lookout");
        expect(value).toEqual([{ lookout: true }]);
    });

    it("reads the instruments, and what each character plays", () => {
        expect(refsFrom({ instrument: [{ id: "guitar" }], character: [{ id: "kurt", plays: [{ instrument: "guitar" }] }, { id: "cop" }] })).toMatchObject({
            instruments: ["guitar"], characterInstruments: { kurt: ["guitar"], cop: [] },
        });
    });

    it("reads each ranking's entries", () => {
        expect(refsFrom({ ranking: [{ id: "charts", entries: [{ id: "paws" }, { id: "dog" }] }] })).toMatchObject({ rankings: ["charts"], rankingEntries: { charts: ["paws", "dog"] } });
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

    it("authors a cloud of smoke over one hotspot and then another, and takes one off", () => {
        let value: Effect[] = [{ wait: 100 }];
        const onChange = vi.fn((v: Effect[]) => { value = v; });
        const withHotspots = { ...refs, hotspots: ["mural", "painter"] };
        const c = render(<EffectList value={value} refs={withHotspots} onChange={onChange} />);
        const again = () => act(() => root!.render(<EffectList value={value} refs={withHotspots} onChange={onChange} />));
        pick(c, "Effect 1: kind", "smoke");
        expect(value).toEqual([{ smoke: ["mural"] }]);
        again();
        pick(c, "Effect 1: one more hotspot", "painter");
        expect(value).toEqual([{ smoke: ["mural", "painter"] }]);
        again();
        pick(c, "Effect 1: hotspot 1", "");
        expect(value).toEqual([{ smoke: ["painter"] }]);
    });

    it("authors a call-out on the bag, the goals or a world's button", () => {
        let value: Effect[] = [{ wait: 100 }];
        const onChange = vi.fn((v: Effect[]) => { value = v; });
        const c = render(<EffectList value={value} refs={refs} onChange={onChange} />);
        const again = () => act(() => root!.render(<EffectList value={value} refs={refs} onChange={onChange} />));
        pick(c, "Effect 1: kind", "announce");
        expect(value).toEqual([{ announce: "", at: "bag" }]);
        again();
        type(c, "Effect 1: call-out", "Now you can dream!");
        expect(value).toEqual([{ announce: "Now you can dream!", at: "bag" }]);
        again();
        pick(c, "Effect 1: button", "street");
        expect(value).toEqual([{ announce: "Now you can dream!", at: "street" }]);
    });

    it("authors a zoom on the protagonist, a dolly zoom on a face over a time, and an expression", () => {
        let value: Effect[] = [{ wait: 100 }];
        const onChange = vi.fn((v: Effect[]) => { value = v; });
        const withHotspots = { ...refs, hotspots: ["fame", "rival"] };
        const c = render(<EffectList value={value} refs={withHotspots} onChange={onChange} />);
        const again = () => act(() => root!.render(<EffectList value={value} refs={withHotspots} onChange={onChange} />));
        pick(c, "Effect 1: kind", "zoom");
        again();
        pick(c, "Effect 1: hotspot", "");
        expect(value).toEqual([{ zoom: "player" }]);
        again();
        pick(c, "Effect 1: kind", "dollyZoom");
        expect(value).toEqual([{ dollyZoom: "player" }]);
        again();
        pick(c, "Effect 1: hotspot", "rival");
        expect(value).toEqual([{ dollyZoom: "rival" }]);
        again();
        act(() => {
            const input = c.querySelector<HTMLInputElement>('input[aria-label="Effect 1: milliseconds"]')!;
            Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!.call(input, "2500");
            input.dispatchEvent(new Event("input", { bubbles: true }));
        });
        expect(value).toEqual([{ dollyZoom: "rival", ms: 2500 }]);
        again();
        pick(c, "Effect 1: kind", "pullBack");
        expect(value).toEqual([{ pullBack: "wide" }]);
        again();
        act(() => {
            const input = c.querySelector<HTMLInputElement>('input[aria-label="Effect 1: milliseconds"]')!;
            Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!.call(input, "6000");
            input.dispatchEvent(new Event("input", { bubbles: true }));
        });
        expect(value).toEqual([{ pullBack: "wide", ms: 6000 }]);
        again();
        pick(c, "Effect 1: kind", "snap");
        expect(value).toEqual([{ snap: "{band}" }]);
        again();
        pick(c, "Effect 1: kind", "expression");
        expect(value).toEqual([{ expression: "surprised" }]);
        again();
        pick(c, "Effect 1: expression", "neutral");
        expect(value).toEqual([{ expression: "neutral" }]);
        again();
        pick(c, "Effect 1: who", "bartender");
        expect(value).toEqual([{ expression: "neutral", by: "bartender" }]);
    });

    it("authors a hold of one of the game's objects, by the protagonist or a character, and a put away", () => {
        let value: Effect[] = [{ wait: 100 }];
        const onChange = vi.fn((v: Effect[]) => { value = v; });
        const c = render(<EffectList value={value} refs={refs} onChange={onChange} />);
        pick(c, "Effect 1: kind", "hold");
        expect(value).toEqual([{ hold: "guitar" }]);
        act(() => root!.render(<EffectList value={value} refs={refs} onChange={onChange} />));
        pick(c, "Effect 1: hold", "electric-guitar");
        expect(value).toEqual([{ hold: "electric-guitar" }]);
        act(() => root!.render(<EffectList value={value} refs={refs} onChange={onChange} />));
        pick(c, "Effect 1: who", "bartender");
        expect(value).toEqual([{ hold: "electric-guitar", by: "bartender" }]);
        act(() => root!.render(<EffectList value={value} refs={refs} onChange={onChange} />));
        pick(c, "Effect 1: kind", "putAway");
        expect(value).toEqual([{ putAway: true }]);
    });

    it("authors a show ranking with the game's first ranking", () => {
        let value: Effect[] = [{ wait: 100 }];
        const onChange = vi.fn((v: Effect[]) => { value = v; });
        const c = render(<EffectList value={value} refs={refs} onChange={onChange} />);
        pick(c, "Effect 1: kind", "showRanking");
        expect(value).toEqual([{ showRanking: "charts" }]);
    });

    it("authors a song from the dream: the picks, the essentials and the spots, and a sing", () => {
        const metres: GameRefs = { ...refs, units: "metres" };
        let value: Effect[] = [{ wait: 100 }];
        const onChange = vi.fn((v: Effect[]) => { value = v; });
        const c = render(<EffectList value={value} refs={metres} onChange={onChange} />);
        pick(c, "Effect 1: kind", "compose");
        expect(value).toEqual([{ compose: 4, essentials: [], spots: [] }]);
        act(() => root!.render(<EffectList value={value} refs={metres} onChange={onChange} />));
        type(c, "Effect 1: essentials", "bartender, guitar");
        expect(value).toEqual([{ compose: 4, essentials: ["bartender", "guitar"], spots: [] }]);
        act(() => root!.render(<EffectList value={value} refs={metres} onChange={onChange} />));
        act(() => (Array.from(c.querySelectorAll("button")).find((b) => b.textContent === "+ spot") as HTMLButtonElement).click());
        expect((value[0] as { spots: unknown[] }).spots).toHaveLength(1);
        act(() => root!.render(<EffectList value={value} refs={metres} onChange={onChange} />));
        pick(c, "Effect 1: kind", "sing");
        expect(value).toEqual([{ sing: "" }]);
    });

    // Punland #476: a song candidate may rest in a pose at its spot.
    it("picks a pose for each compose spot, keeps it as the spot moves, and drops it for standing", () => {
        const metres: GameRefs = { ...refs, units: "metres" };
        let value: Effect[] = [{ compose: 1, essentials: ["bartender"], spots: [{ x: 1, z: -2 }] }];
        const onChange = vi.fn((v: Effect[]) => { value = v; });
        const c = render(<EffectList value={value} refs={metres} onChange={onChange} />);
        const spots = () => (value[0] as { spots: unknown[] }).spots;
        pick(c, "Effect 1: spot 1 pose", "sit");
        expect(spots()).toEqual([{ x: 1, z: -2, pose: "sit" }]);
        act(() => root!.render(<EffectList value={value} refs={metres} onChange={onChange} />));
        expect(c.querySelector<HTMLSelectElement>('select[aria-label="Effect 1: spot 1 pose"]')?.value).toBe("sit");
        type(c, "Effect 1: spot 1 x", "3");
        expect(spots()).toEqual([{ x: 3, z: -2, pose: "sit" }]);
        act(() => root!.render(<EffectList value={value} refs={metres} onChange={onChange} />));
        pick(c, "Effect 1: spot 1 pose", "");
        expect(spots()).toEqual([{ x: 3, z: -2 }]);
    });

        it("drops an empty when from a reaction", () => {
        const onChange = vi.fn();
        const reactions: Reaction[] = [{ when: [{ has: "map" }], effects: [] }];
        const c = render(<ReactionList value={reactions} refs={refs} onChange={onChange} />);
        act(() => c.querySelector<HTMLButtonElement>('button[aria-label="Remove condition 1"]')!.click());
        expect(onChange).toHaveBeenLastCalledWith([{ effects: [] }]);
    });

    // Punland #603 (schema 1.50): bandNamed, songs, nameBand, compose.onWritten, room.hints.
    it("authors bandNamed, songs, nameBand, compose.onWritten, and conditional room hints (1.50)", () => {
        const onCondition = vi.fn();
        const c = render(<ConditionList value={[{ has: "map" }]} refs={refs} onChange={onCondition} />);
        pick(c, "Condition 1: kind", "bandNamed");
        expect(onCondition).toHaveBeenLastCalledWith([{ bandNamed: true }]);
        pick(c, "Condition 1: kind", "songs");
        expect(onCondition).toHaveBeenLastCalledWith([{ songs: { atLeast: 1 } }]);
        act(() => root?.unmount());

        const s = render(<ConditionList value={[{ songs: { atLeast: 1 } }]} refs={refs} onChange={onCondition} />);
        type(s, "Condition 1: at least", "2");
        expect(onCondition).toHaveBeenLastCalledWith([{ songs: { atLeast: 2 } }]);
        act(() => root?.unmount());

        const onEffect = vi.fn();
        const e = render(<EffectList value={[{ say: "" }]} refs={refs} onChange={onEffect} />);
        pick(e, "Effect 1: kind", "nameBand");
        expect(onEffect).toHaveBeenLastCalledWith([{ nameBand: true }]);
        act(() => root?.unmount());

        const comp = render(
            <EffectList
                value={[{ compose: 3, memories: true, spots: [{ x: -1, z: -1 }, { x: 0, z: -1 }, { x: 1, z: -1 }] }]}
                refs={refs}
                onChange={onEffect}
            />,
        );
        const addOnWritten = [...comp.querySelectorAll("button")].find((b) => b.textContent?.includes("Add effect 1 onwritten"))!;
        act(() => addOnWritten.click());
        expect(onEffect).toHaveBeenLastCalledWith([
            {
                compose: 3,
                memories: true,
                spots: [{ x: -1, z: -1 }, { x: 0, z: -1 }, { x: 1, z: -1 }],
                onWritten: [{ say: "" }],
            },
        ]);
        act(() => root?.unmount());

        const onRoom = vi.fn();
        const roomObj: Room = {
            id: "feed",
            world: "street",
            model: "scene/feed",
            label: "FEED",
            place: { verb: "On", name: "the feed" },
            hint: "Name the band.",
            start: { x: 0, z: -1 },
            walkable: [{ x: -2, z: -2 }, { x: 2, z: -2 }, { x: 2, z: 0 }, { x: -2, z: 0 }],
            hotspots: [],
        };
        const r = render(<RoomFields room={roomObj} refs={refs} sceneModels={["scene/feed"]} onChange={onRoom} />);
        const addHint = [...r.querySelectorAll("button")].find((b) => b.textContent?.includes("Add conditional hint"))!;
        act(() => addHint.click());
        expect(onRoom).toHaveBeenLastCalledWith({ ...roomObj, hints: [{ text: "" }] });
    });

    // Punland #605 (schema 1.51): day, showNight, dayOver, ago of day, startDay, endDay.
    it("authors day, showNight, dayOver, ago of day, startDay, and endDay (1.51)", () => {
        const onCondition = vi.fn();
        const c = render(<ConditionList value={[{ has: "map" }]} refs={refs} onChange={onCondition} />);
        pick(c, "Condition 1: kind", "day");
        expect(onCondition).toHaveBeenLastCalledWith([{ day: { atLeast: 1 } }]);
        pick(c, "Condition 1: kind", "showNight");
        expect(onCondition).toHaveBeenLastCalledWith([{ showNight: true }]);
        pick(c, "Condition 1: kind", "dayOver");
        expect(onCondition).toHaveBeenLastCalledWith([{ dayOver: true }]);
        pick(c, "Condition 1: kind", "ran");
        expect(onCondition).toHaveBeenLastCalledWith([{ ran: refs.rooms[0] }]);
        act(() => root?.unmount());

        const d = render(<ConditionList value={[{ day: { atLeast: 1 } }]} refs={refs} onChange={onCondition} />);
        type(d, "Condition 1: at least", "3");
        expect(onCondition).toHaveBeenLastCalledWith([{ day: { atLeast: 3 } }]);
        act(() => root?.unmount());

        const a = render(<ConditionList value={[{ ago: { flag: "door-open" }, steps: 2 }]} refs={refs} onChange={onCondition} />);
        pick(a, "Condition 1: unit", "day");
        expect(onCondition).toHaveBeenLastCalledWith([{ ago: { flag: "door-open" }, steps: 2, of: "day" }]);
        act(() => root?.unmount());

        const onEffect = vi.fn();
        const e = render(<EffectList value={[{ say: "" }]} refs={refs} onChange={onEffect} />);
        pick(e, "Effect 1: kind", "startDay");
        expect(onEffect).toHaveBeenLastCalledWith([{ startDay: true }]);
        pick(e, "Effect 1: kind", "endDay");
        expect(onEffect).toHaveBeenLastCalledWith([{ endDay: true }]);
    });

    // Issue #1872 (Punland 1.54): computed changeStat.by and highest.tie selector.
    it("edits computed changeStat.by amount mode and highest.tie selector (schema 1.54)", () => {
        const multiStatRefs: GameRefs = { ...refs, stats: ["followers", "music", "looks", "total"] };

        const onEffect = vi.fn();
        const fixed = render(<EffectList value={[{ changeStat: "followers", by: 5 }]} refs={multiStatRefs} onChange={onEffect} />);
        pick(fixed, "Effect 1: amount mode", "computed");
        expect(onEffect).toHaveBeenLastCalledWith([{ changeStat: "followers", by: { stat: "followers" } }]);
        act(() => root?.unmount());

        const computed = render(
            <EffectList value={[{ changeStat: "followers", by: { stat: "total", times: 2, plus: 5 } }]} refs={multiStatRefs} onChange={onEffect} />,
        );
        pick(computed, "Effect 1: source stat", "music");
        expect(onEffect).toHaveBeenLastCalledWith([{ changeStat: "followers", by: { stat: "music", times: 2, plus: 5 } }]);
        type(computed, "Effect 1: times", "1");
        expect(onEffect).toHaveBeenLastCalledWith([{ changeStat: "followers", by: { stat: "total", plus: 5 } }]);
        type(computed, "Effect 1: plus", "0");
        expect(onEffect).toHaveBeenLastCalledWith([{ changeStat: "followers", by: { stat: "total", times: 2 } }]);
        const maxToggle = computed.querySelector<HTMLInputElement>('input[aria-label="Effect 1: max cap on"]')!;
        act(() => maxToggle.click());
        expect(onEffect).toHaveBeenLastCalledWith([{ changeStat: "followers", by: { stat: "total", times: 2, plus: 5, max: 100 } }]);
        pick(computed, "Effect 1: amount mode", "number");
        expect(onEffect).toHaveBeenLastCalledWith([{ changeStat: "followers", by: 1 }]);
        act(() => root?.unmount());

        const capped = render(
            <EffectList value={[{ changeStat: "followers", by: { stat: "total", max: 50 } }]} refs={multiStatRefs} onChange={onEffect} />,
        );
        type(capped, "Effect 1: max", "80");
        expect(onEffect).toHaveBeenLastCalledWith([{ changeStat: "followers", by: { stat: "total", max: 80 } }]);
        act(() => root?.unmount());

        const onCondition = vi.fn();
        const hi = render(
            <ConditionList value={[{ highest: "music", among: ["music", "looks"] }]} refs={multiStatRefs} onChange={onCondition} />,
        );
        pick(hi, "Condition 1: tie", "recent");
        expect(onCondition).toHaveBeenLastCalledWith([{ highest: "music", among: ["music", "looks"], tie: "recent" }]);
        act(() => root?.unmount());

        const hiRecent = render(
            <ConditionList value={[{ highest: "music", among: ["music", "looks"], tie: "recent" }]} refs={multiStatRefs} onChange={onCondition} />,
        );
        // Changing highest or among preserves tie: "recent".
        pick(hiRecent, "Condition 1: highest", "looks");
        expect(onCondition).toHaveBeenLastCalledWith([{ highest: "looks", among: ["music", "looks"], tie: "recent" }]);
        const addStat = hiRecent.querySelector<HTMLButtonElement>('button[aria-label="Condition 1: add a stat to compare"]')!;
        act(() => addStat.click());
        expect(onCondition).toHaveBeenLastCalledWith([{ highest: "music", among: ["music", "looks", "followers"], tie: "recent" }]);
        // Switching back to "first" omits tie (default).
        pick(hiRecent, "Condition 1: tie", "first");
        expect(onCondition).toHaveBeenLastCalledWith([{ highest: "music", among: ["music", "looks"] }]);
    });
});

describe("links to the referenced objects' editors (issue 1698)", () => {
    const hrefs = (c: HTMLElement) => Object.fromEntries([...c.querySelectorAll("a")].map((a) => [a.getAttribute("aria-label") ?? a.textContent, a.getAttribute("href")]));
    const linked = (node: React.ReactNode) => render(<EditorLinkProvider projectId="p1">{node}</EditorLinkProvider>);

    it("puts an open link beside each picked reference, a goal opening its act", () => {
        const withActs = { ...refs, goalActs: { star: "1" } };
        const effects: Effect[] = [{ say: "Hi", by: "bartender" }, { goTo: "pub" }, { give: "map" }, { set: "door-open", to: true }, { changeStat: "followers", by: 1 }, { reachGoal: "star" }];
        const conditions: Condition[] = [{ visited: "street" }, { world: "street" }, { act: "1" }];
        const c = linked(<><EffectList value={effects} refs={withActs} onChange={() => {}} /><ConditionList value={conditions} refs={withActs} onChange={() => {}} /></>);
        expect(hrefs(c)).toEqual({
            "Open bartender": "/project/p1/game?kind=character&id=bartender",
            "Open pub": "/project/p1/rooms/pub",
            "Open map": "/project/p1/game?kind=item&id=map",
            "Open door-open": "/project/p1/game?kind=flag&id=door-open",
            "Open followers": "/project/p1/game?kind=stat&id=followers",
            "Open star": "/project/p1/game?kind=act&id=1",
            "Open street": "/project/p1/game?kind=world&id=street",
            "Open 1": "/project/p1/game?kind=act&id=1",
        });
    });

    it("links nothing that is missing, unpicked, or outside a game editor", () => {
        const effects: Effect[] = [{ give: "nope" }, { say: "Hi" }, { goTo: "pub" }];
        expect(linked(<EffectList value={effects} refs={refs} onChange={() => {}} />).querySelectorAll("a")).toHaveLength(1);
        expect(render(<EffectList value={effects} refs={refs} onChange={() => {}} />).querySelectorAll("a")).toHaveLength(0);
    });

    it("links a room hotspot's character and the room its exit leads to", () => {
        const room = { id: "pub", hotspots: [], walkable: [{ x: 0, y: 0 }, { x: 10, y: 0 }, { x: 0, y: 10 }] } as unknown as Room;
        const cop: Hotspot = { id: "cop", name: "Cop", verb: "Talk to", target: { entity: "bartender", at: { x: 1, y: 1 } }, walkTo: { x: 1, y: 1 }, interactions: [] };
        const door: Hotspot = { id: "door", name: "Door", verb: "Go out", target: { node: "door" }, walkTo: { x: 1, y: 1 }, interactions: [{ verb: "go", effects: [{ goTo: "street" }] }] };
        const props = { room, refs, entities: { state: "loaded", byId: new Map() } as const, onChange: () => {}, onRename: () => {}, onDelete: () => {} };
        expect(hrefs(linked(<HotspotFields hotspot={cop} {...props} />))["Open bartender"]).toBe("/project/p1/game?kind=character&id=bartender");
        act(() => root?.unmount());
        expect(hrefs(linked(<HotspotFields hotspot={door} {...props} />)).street).toBe("/project/p1/rooms/street");
    });
});
