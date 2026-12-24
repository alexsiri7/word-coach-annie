"use client";

import { dealStates } from "@/lib/game/deal-states";
import type { Deal } from "@/schemas/game-objects";
import { findField, showField } from "./field-focus";
import { refName, type GameRefs } from "./rule-editor";

const COLUMNS = ["Deal", "Reaches", "Asks", "Judge", "Show / say", "States"];

/** A character's deals side by side, each with what makes it exist, stated, ready and done. A deal's id goes to its form below. */
export function DealsTable({ deals, refs }: { deals: Deal[]; refs: GameRefs }) {
    if (deals.length === 0) return null;
    const goalName = (id: string) => refName(refs, "goals", id);
    const openDeal = (index: number) => {
        const form = findField(document, `deals[${index}]`);
        if (form) showField(form);
    };
    return (
        <div className="overflow-x-auto">
            <table className="w-full min-w-[36rem] text-xs" aria-label="Deals at a glance">
                <thead>
                    <tr>
                        {COLUMNS.map((column) => <th key={column} scope="col" className="p-1 text-left font-medium text-text-muted">{column}</th>)}
                    </tr>
                </thead>
                <tbody>
                    {deals.map((deal, i) => (
                        <tr key={i} className="border-t border-border align-top">
                            <th scope="row" className="p-1 text-left font-medium">
                                <button type="button" className="text-left text-accent hover:underline" onClick={() => openDeal(i)}>{deal.id || `Deal ${i + 1}`}</button>
                            </th>
                            <td className="p-1">{deal.reaches ? goalName(deal.reaches) : "–"}</td>
                            <td className="p-1">{deal.asks}</td>
                            <td className="p-1">{deal.judge}</td>
                            <td className="p-1">
                                {deal.show && <span className="block">{deal.show.map((id) => refName(refs, "items", id)).join(" or ")}</span>}
                                {deal.say && <span className="block">“{deal.say}”</span>}
                                {!deal.show && !deal.say && "–"}
                            </td>
                            <td className="p-1">
                                <ul>
                                    {dealStates(deal, goalName).map(({ state, text }) => (
                                        <li key={state}><span className="font-medium">{state}:</span> {text}</li>
                                    ))}
                                </ul>
                            </td>
                        </tr>
                    ))}
                </tbody>
            </table>
        </div>
    );
}
