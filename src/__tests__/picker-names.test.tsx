// @vitest-environment jsdom
import { describe, it, expect, afterEach } from "vitest";
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { ConditionList, EffectList, RefSelect, conditionRefName, optionText, refName, refsFrom } from "@/components/game-editor/rule-editor";
import { screenplay, whenSummary } from "@/lib/game/cutscene";
import type { Condition, Effect } from "@/schemas/game-objects";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

/** Issue 1820: pickers show each object's name, with its id beside it; the value stays the id. */

const refs = refsFrom({
    item: [{ id: "mane-string", name: "Mane string" }, { id: "working-guitar", name: "A working guitar" }, { id: "plain", name: "plain" }],
    flag: [{ id: "door-open" }],
    act: [{ id: "1", name: "The pub", goals: [{ id: "lives-here", name: "Find where she lives", goals: [{ id: "knock", name: "Knock on the door" }] }] }],
    room: [
        { id: "pub", label: "The Crown", place: { name: "the Crown pub" }, hotspots: [{ id: "barman", name: "Barman", target: { entity: "bartender" } }, { id: "door", name: "Front door", target: { node: "door" } }] },
        { id: "street", label: "High Street" },
    ],
    character: [{ id: "bartender", name: "Big Al" }],
    object: [{ id: "amp", name: "Old amp" }],
    question: [{ id: "where", text: "Where does she live?" }],
    ranking: [{ id: "charts", name: "The charts", entries: [{ id: "paws", name: "Paws" }] }],
    instrument: [{ id: "bass", name: "Bass guitar" }],
});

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

const optionsOf = (container: HTMLElement, label: string) =>
    [...container.querySelector<HTMLSelectElement>(`select[aria-label="${label}"]`)!.options].map((o) => [o.value, o.textContent]);

describe("picker names (issue 1820)", () => {
    it("reads each named kind's names from the refs, leaving out kinds without names and names that are just the id", () => {
        expect(refs.names?.items).toEqual({ "mane-string": "Mane string", "working-guitar": "A working guitar" });
        expect(refs.names?.goals).toEqual({ "lives-here": "Find where she lives", knock: "Knock on the door" });
        expect(refs.names?.acts).toEqual({ 1: "The pub" });
        // A room is called by its place's name, else its label.
        expect(refs.names?.rooms).toEqual({ pub: "the Crown pub", street: "High Street" });
        expect(refs.names?.questions).toEqual({ where: "Where does she live?" });
        expect(refs.names?.hotspots).toEqual({ barman: "Barman", door: "Front door" });
        expect(refs.names?.movers).toEqual({ barman: "Barman" });
        expect(refs.rankingEntryNames).toEqual({ charts: { paws: "Paws" } });
        expect(refs.names).not.toHaveProperty("flags");
        expect(refName(refs, "flags", "door-open")).toBe("door-open");
        expect(conditionRefName(refs, "has", "mane-string")).toBe("Mane string");
        expect(conditionRefName(refs, "flag", "door-open")).toBe("door-open");
    });

    it("lists each option as its name and id, keeps the id as the value, and still marks a missing id", () => {
        expect(optionText("mane-string", refs.names?.items)).toBe("Mane string — mane-string");
        expect(optionText("plain", refs.names?.items)).toBe("plain");
        const picked: (string | undefined)[] = [];
        const c = render(<RefSelect label="Item" value="ghost" options={refs.items} names={refs.names?.items} onChange={(v) => picked.push(v)} />);
        expect(optionsOf(c, "Item")).toEqual([
            ["ghost", "ghost (missing)"],
            ["mane-string", "Mane string — mane-string"],
            ["working-guitar", "A working guitar — working-guitar"],
            ["plain", "plain"],
        ]);
        const select = c.querySelector<HTMLSelectElement>('select[aria-label="Item"]')!;
        act(() => {
            select.value = "working-guitar";
            select.dispatchEvent(new Event("change", { bubbles: true }));
        });
        expect(picked).toEqual(["working-guitar"]);
    });

    it("names the picked option in the picker's title, so a cut-off one can be read in full", () => {
        const c = render(<RefSelect label="Item" value="mane-string" options={refs.items} names={refs.names?.items} onChange={() => {}} />);
        expect(c.querySelector('select[aria-label="Item"]')!.getAttribute("title")).toBe("Mane string — mane-string");
    });

    it("shows names in the rule editor's pickers: goals indented under their parents, flags by id", () => {
        const conditions: Condition[] = [{ has: "mane-string" }, { goal: "knock" }, { flag: "door-open" }];
        const c = render(<ConditionList value={conditions} refs={refs} onChange={() => {}} />);
        expect(optionsOf(c, "Condition 1: has")).toContainEqual(["mane-string", "Mane string — mane-string"]);
        expect(optionsOf(c, "Condition 2: goal")).toEqual([
            ["lives-here", "Find where she lives — lives-here"],
            ["knock", "   Knock on the door — knock"],
        ]);
        expect(optionsOf(c, "Condition 3: flag")).toEqual([["door-open", "door-open"]]);
    });

    it("shows names in an effect's pickers, a ranking's entries included", () => {
        const effects: Effect[] = [{ talk: "bartender" }, { zoom: "door" }];
        const c = render(<EffectList value={effects} refs={refs} onChange={() => {}} />);
        expect(optionsOf(c, "Effect 1: talk")).toContainEqual(["bartender", "Big Al — bartender"]);
        expect(optionsOf(c, "Effect 2: hotspot")).toContainEqual(["door", "Front door — door"]);
        const r = render(<ConditionList value={[{ rank: "charts", entry: "paws", atMost: 3 }]} refs={refs} onChange={() => {}} />);
        expect(optionsOf(r, "Condition 1: entry")).toEqual([["paws", "Paws — paws"]]);
    });

    it("writes a cutscene's conditions and beats with names", () => {
        expect(whenSummary([{ has: "mane-string" }, { not: { visited: "street" } }, { inBand: "bartender" }], (id) => id, (cond, id) => conditionRefName(refs, cond, id)))
            .toBe("has Mane string, not visited High Street, Big Al is in the band");
        const steps = screenplay([{ hold: "amp" }, { showRanking: "charts" }, { join: "bartender", as: "bass" }, { zoom: "door" }, { ask: "where" }], {
            protagonist: "Kurt",
            character: (id) => refName(refs, "characters", id),
            room: (id) => id, item: (id) => id, stat: (id) => id, goal: (id) => id, mover: (id) => id,
            object: (id) => refName(refs, "objects", id),
            ranking: (id) => refName(refs, "rankings", id),
            instrument: (id) => refName(refs, "instruments", id),
            hotspot: (id) => refName(refs, "hotspots", id),
            question: (id) => refName(refs, "questions", id),
        });
        expect(steps.map((s) => s.text)).toEqual([
            "Kurt holds Old amp, ready to play.",
            "The chart opens: The charts.",
            "Big Al joins the band on Bass guitar.",
            "The camera moves in on Front door.",
            "Question opens: Where does she live?",
        ]);
    });
});
