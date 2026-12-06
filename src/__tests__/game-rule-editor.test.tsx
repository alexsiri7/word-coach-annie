// @vitest-environment jsdom
import { describe, it, expect, vi, afterEach } from "vitest";
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import {
    ConditionList, EMPTY_REFS, EffectList, ReactionList, parseFlagValue, refsFrom, type GameRefs, type Reaction,
} from "@/components/game-editor/rule-editor";
import type { Condition, Effect, Hotspot, Room } from "@/schemas/game-objects";
import { EditorLinkProvider } from "@/components/game-editor/editor-link";
import { HotspotFields } from "@/components/room-editor/room-panel";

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

    it("authors a join on one of the character's instruments, and a band condition's skill and size", () => {
        let value: Effect[] = [{ wait: 100 }];
        const onChange = vi.fn((v: Effect[]) => { value = v; });
        const c = render(<EffectList value={value} refs={refs} onChange={onChange} />);
        pick(c, "Effect 1: kind", "join");
        expect(value).toEqual([{ join: "bartender", as: "drums" }]);
        act(() => root!.render(<EffectList value={value} refs={refs} onChange={onChange} />));
        const on = c.querySelector<HTMLSelectElement>('select[aria-label="Effect 1: on"]')!;
        expect([...on.options].map((o) => o.value)).toEqual(["drums"]);

        // Another character joins on one of theirs; one who plays nothing is listed, says why, and can't be picked.
        const many = { ...refs, characters: ["bartender", "coach", "eve"], characterInstruments: { bartender: ["drums"], coach: ["guitar"], eve: [] } };
        const joins = render(<EffectList value={value} refs={many} onChange={onChange} />);
        const who = joins.querySelector<HTMLSelectElement>('select[aria-label="Effect 1: join"]')!;
        expect([...who.options].map((o) => [o.textContent, o.disabled])).toEqual([["bartender", false], ["coach", false], ["eve (plays nothing yet)", true]]);
        expect(joins.textContent).not.toContain("No character plays an instrument yet");
        pick(joins, "Effect 1: join", "coach");
        expect(value).toEqual([{ join: "coach", as: "guitar" }]);
        const firstPlays = vi.fn();
        const fresh = render(<EffectList value={[{ wait: 100 }]} refs={{ ...many, characters: ["eve", "coach"] }} onChange={firstPlays} />);
        pick(fresh, "Effect 1: kind", "join");
        expect(firstPlays).toHaveBeenLastCalledWith([{ join: "coach", as: "guitar" }]);
        // When nobody plays anything yet, the row says so rather than leaving two blank pickers.
        const nobody = render(<EffectList value={[{ join: "", as: "" }]} refs={{ ...many, characterInstruments: { bartender: [], coach: [], eve: [] } }} onChange={() => {}} />);
        expect(nobody.textContent).toContain("No character plays an instrument yet.");

        // A saved join by a character who has since stopped playing keeps its instrument, and says why.
        const stopped = render(<EffectList value={[{ join: "eve", as: "drums" }]} refs={many} onChange={() => {}} />);
        expect(stopped.querySelector('select[aria-label="Effect 1: join"]')!.textContent).toContain("eve (plays nothing yet)");
        expect(stopped.querySelector('select[aria-label="Effect 1: on"]')!.textContent).toContain("drums (eve doesn't play it)");
        const stale = render(<EffectList value={[{ join: "coach", as: "drums" }]} refs={many} onChange={() => {}} />);
        expect(stale.querySelector('select[aria-label="Effect 1: on"]')!.textContent).toContain("drums (coach doesn't play it)");
        // Before the characters load, the saved instrument still shows; nothing claims who plays what.
        const loading = render(<EffectList value={[{ join: "coach", as: "guitar" }]} refs={EMPTY_REFS} onChange={() => {}} />);
        expect(loading.querySelector('select[aria-label="Effect 1: on"]')!.textContent).toContain("guitar (missing)");
        expect(loading.textContent).not.toContain("plays nothing yet");

        const conditions = vi.fn();
        const has = render(<ConditionList value={[{ bandHas: "guitar" }]} refs={refs} onChange={conditions} />);
        pick(has, "Condition 1: skill", "atLeast");
        expect(conditions).toHaveBeenLastCalledWith([{ bandHas: "guitar", skill: 3 }]);
        const size = render(<ConditionList value={[{ bandSize: { atLeast: 2 } }]} refs={refs} onChange={conditions} />);
        type(size, "Condition 1: members", "4");
        expect(conditions).toHaveBeenLastCalledWith([{ bandSize: { atLeast: 4 } }]);
    });

    it("reads each character's instruments", () => {
        expect(refsFrom({ instrument: [{ id: "guitar" }], character: [{ id: "kurt", plays: [{ instrument: "guitar" }] }, { id: "cop" }] })).toMatchObject({
            instruments: ["guitar"],
            characterInstruments: { kurt: ["guitar"], cop: [] },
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

        it("drops an empty when from a reaction", () => {
        const onChange = vi.fn();
        const reactions: Reaction[] = [{ when: [{ has: "map" }], effects: [] }];
        const c = render(<ReactionList value={reactions} refs={refs} onChange={onChange} />);
        act(() => c.querySelector<HTMLButtonElement>('button[aria-label="Remove condition 1"]')!.click());
        expect(onChange).toHaveBeenLastCalledWith([{ effects: [] }]);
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
