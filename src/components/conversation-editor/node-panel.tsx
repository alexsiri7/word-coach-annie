"use client";

import { useId, useState, type ReactNode } from "react";
import { Plus, Trash2, X } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import {
    GESTURES,
    idProblem,
    MOODS,
    outcomeIdClash,
    TurnLimit,
    type Condition,
    type DialogueNode,
    type ImprovNode,
} from "@/schemas/game-objects";
import { TYPE_LABELS } from "./conversation-canvas";
import { freshId } from "./graph";
import { ConditionList, EMPTY_REFS, EffectList, PlaySelect, type GameRefs } from "@/components/game-editor/rule-editor";

const END = "";

interface NodePanelProps {
    node: DialogueNode;
    nodeIds: string[];
    characterIds: string[];
    /** The ids the node's conditions and effects can name. */
    refs?: GameRefs;
    isEntry: boolean;
    problems: string[];
    onChange: (node: DialogueNode) => void;
    /** Renames the node, or returns why it cannot. */
    onRename: (to: string) => string | null;
    onSetEntry: () => void;
    onDelete: () => void;
}

function Field({ label, children }: { label: string; children: ReactNode }) {
    return (
        <label className="block">
            <span className="block text-xs font-medium text-text-muted mb-1">{label}</span>
            {children}
        </label>
    );
}

/** Where a slot leads: a node, or the end of the conversation. A slot naming a node the conversation lacks still shows it. */
function NextField({ label, value, nodeIds, onChange }: { label: string; value: string | null; nodeIds: string[]; onChange: (next: string | null) => void }) {
    const missing = value !== null && !nodeIds.includes(value);
    return (
        <Field label={label}>
            <select
                value={value ?? END}
                onChange={(e) => onChange(e.target.value === END ? null : e.target.value)}
                className="h-8 w-full rounded-md border border-border bg-surface-raised px-2 text-sm text-text-primary focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent/50"
            >
                <option value={END}>(end conversation)</option>
                {missing && <option value={value}>{`${value} (missing)`}</option>}
                {nodeIds.map((id) => (
                    <option key={id} value={id}>{id}</option>
                ))}
            </select>
        </Field>
    );
}

function IdField({ id, onRename }: { id: string; onRename: (to: string) => string | null }) {
    const [text, setText] = useState(id);
    const [error, setError] = useState<string | null>(null);
    const errorId = useId();
    const commit = () => {
        if (text === id) return setError(null);
        setError(onRename(text));
    };
    return (
        <Field label="Node id">
            <Input
                value={text}
                className="h-8"
                aria-invalid={error !== null || undefined}
                aria-errormessage={error ? errorId : undefined}
                onChange={(e) => setText(e.target.value)}
                onBlur={commit}
                onKeyDown={(e) => {
                    if (e.key === "Enter") e.currentTarget.blur();
                }}
            />
            {error && <span id={errorId} className="block mt-1 text-xs text-danger">{error}</span>}
        </Field>
    );
}

/** The turn limit commits on blur once it is a whole number of at least 1; until then the refusal stays on show. */
function TurnLimitField({ value, onChange }: { value: number | undefined; onChange: (value: number) => void }) {
    const [text, setText] = useState(value === undefined ? "" : String(value));
    const [error, setError] = useState<string | null>(null);
    const errorId = useId();
    const commit = () => {
        const parsed = TurnLimit.safeParse(Number(text));
        setError(parsed.success ? null : parsed.error.issues[0].message);
        if (parsed.success && parsed.data !== value) onChange(parsed.data);
    };
    return (
        <Field label="Turn limit">
            <Input
                type="number"
                min={1}
                step={1}
                inputMode="numeric"
                value={text}
                className="h-8"
                aria-invalid={error !== null || undefined}
                aria-errormessage={error ? errorId : undefined}
                onChange={(e) => setText(e.target.value)}
                onBlur={commit}
            />
            {error && <span id={errorId} className="block mt-1 text-xs text-danger">{error}</span>}
        </Field>
    );
}

function ListHeading({ label, onAdd }: { label: string; onAdd: () => void }) {
    return (
        <div className="flex items-center justify-between">
            <span className="text-xs font-medium text-text-muted">{label}</span>
            <Button variant="ghost" size="sm" className="h-7 gap-1 px-2 text-xs" onClick={onAdd} aria-label={`Add ${label.toLowerCase().replace(/s$/, "")}`}>
                <Plus className="h-3.5 w-3.5" />
                Add
            </Button>
        </div>
    );
}

function RemoveButton({ label, onClick }: { label: string; onClick: () => void }) {
    return (
        <Button variant="ghost" size="icon" className="h-7 w-7 text-text-muted hover:text-danger" onClick={onClick} aria-label={label}>
            <X className="h-3.5 w-3.5" />
        </Button>
    );
}

const replaceAt = <T,>(list: T[], index: number, value: T) => list.map((item, i) => (i === index ? value : item));
const removeAt = <T,>(list: T[], index: number) => list.filter((_, i) => i !== index);

/** A line's conditions, left out of the line when it has none. */
function WhenField<L extends { when?: Condition[] }>({ line, refs, onChange }: { line: L; refs: GameRefs; onChange: (line: L) => void }) {
    const withWhen = (when: Condition[]): L => {
        const changed = { ...line };
        if (when.length) changed.when = when;
        else delete changed.when;
        return changed;
    };
    // Not a <label>: a click on its caption would press the list's first button and add a condition.
    return (
        <div>
            <span className="block text-xs font-medium text-text-muted mb-1">When</span>
            <ConditionList refs={refs} value={line.when ?? []} onChange={(when) => onChange(withWhen(when))} />
        </div>
    );
}

function SheetPartList({
    label,
    itemLabel,
    value,
    refs,
    onChange,
}: {
    label: string;
    itemLabel: string;
    value: { when?: Condition[]; text: string }[];
    refs: GameRefs;
    onChange: (value: { when?: Condition[]; text: string }[]) => void;
}) {
    return (
        <div className="space-y-2">
            <ListHeading label={label} onAdd={() => onChange([...value, { text: "" }])} />
            {value.map((line, i) => {
                const set = (changed: typeof line) => onChange(replaceAt(value, i, changed));
                return (
                    <fieldset key={i} className="space-y-2 rounded-md border border-border p-2">
                        <div className="flex items-start gap-1">
                            <Textarea
                                rows={2}
                                aria-label={`${itemLabel} ${i + 1}`}
                                value={line.text}
                                className="flex-1"
                                onChange={(e) => set({ ...line, text: e.target.value })}
                            />
                            <RemoveButton label={`Remove ${itemLabel.toLowerCase()} ${i + 1}`} onClick={() => onChange(removeAt(value, i))} />
                        </div>
                        <WhenField line={line} refs={refs} onChange={set} />
                    </fieldset>
                );
            })}
        </div>
    );
}

function ImprovFields({ node, nodeIds, refs, onChange }: { node: ImprovNode; nodeIds: string[]; refs: GameRefs; onChange: (node: ImprovNode) => void }) {
    const text = (field: "persona" | "canned") => ({
        value: node[field],
        onChange: (e: { target: { value: string } }) => onChange({ ...node, [field]: e.target.value }),
    });
    return (
        <>
            <Field label="Persona"><Textarea rows={3} {...text("persona")} /></Field>
            <SheetPartList label="Situation" itemLabel="Situation" value={node.situation} refs={refs} onChange={(situation) => onChange({ ...node, situation })} />
            <SheetPartList label="Knows" itemLabel="Knows" value={node.knows} refs={refs} onChange={(knows) => onChange({ ...node, knows })} />
            <SheetPartList label="Must not reveal" itemLabel="Must not reveal" value={node.mustNotReveal} refs={refs} onChange={(mustNotReveal) => onChange({ ...node, mustNotReveal })} />
            <div className="space-y-2">
                <ListHeading label="What they know now" onAdd={() => onChange({ ...node, brief: [...node.brief, { text: "" }] })} />
                {node.brief.map((line, i) => {
                    const set = (changed: typeof line) => onChange({ ...node, brief: replaceAt(node.brief, i, changed) });
                    return (
                        <fieldset key={i} className="space-y-2 rounded-md border border-border p-2">
                            <div className="flex items-end gap-1">
                                <Input aria-label={`Knows now ${i + 1}`} value={line.text} className="h-8 flex-1" onChange={(e) => set({ ...line, text: e.target.value })} />
                                <RemoveButton label={`Remove knows now ${i + 1}`} onClick={() => onChange({ ...node, brief: removeAt(node.brief, i) })} />
                            </div>
                            <WhenField line={line} refs={refs} onChange={set} />
                        </fieldset>
                    );
                })}
            </div>
            <div className="space-y-2">
                <ListHeading label="Must say" onAdd={() => onChange({ ...node, mustSay: [...node.mustSay, { text: "" }] })} />
                {node.mustSay.map((line, i) => {
                    const set = (changed: typeof line) => onChange({ ...node, mustSay: replaceAt(node.mustSay, i, changed) });
                    return (
                        <fieldset key={i} className="space-y-2 rounded-md border border-border p-2">
                            <div className="flex items-end gap-1">
                                <Input aria-label={`Must say ${i + 1}`} value={line.text} className="h-8 flex-1" onChange={(e) => set({ ...line, text: e.target.value })} />
                                <RemoveButton label={`Remove must say ${i + 1}`} onClick={() => onChange({ ...node, mustSay: removeAt(node.mustSay, i) })} />
                            </div>
                            <WhenField line={line} refs={refs} onChange={set} />
                            <label className="flex items-center gap-2">
                                <span className="shrink-0 text-[11px] text-text-muted">unless carrying</span>
                                <Input
                                    aria-label={`Must say ${i + 1} unless carrying`}
                                    placeholder="item id"
                                    value={line.unlessHas ?? ""}
                                    className="h-7 text-xs"
                                    onChange={(e) => {
                                        const { unlessHas: _unlessHas, ...rest } = line;
                                        set(e.target.value ? { ...rest, unlessHas: e.target.value } : rest);
                                    }}
                                />
                            </label>
                        </fieldset>
                    );
                })}
            </div>
            <Field label="Escalation (one rung per line)">
                <Textarea
                    rows={3}
                    value={node.escalation.join("\n")}
                    onChange={(e) => onChange({ ...node, escalation: e.target.value === "" ? [] : e.target.value.split("\n") })}
                />
            </Field>
            <div className="space-y-2">
                <ListHeading
                    label="Outcomes"
                    onAdd={() => {
                        const id = freshId("outcome", node.outcomes.map((o) => o.id));
                        onChange({ ...node, outcomes: [...node.outcomes, { id, when: "", effects: [], next: null }] });
                    }}
                />
                {node.outcomes.map((outcome, i) => {
                    const set = (changed: ImprovNode["outcomes"][number]) => onChange({ ...node, outcomes: replaceAt(node.outcomes, i, changed) });
                    return (
                        <fieldset key={i} className="space-y-2 rounded-md border border-border p-2">
                            <div className="flex items-end gap-1">
                                <div className="flex-1">
                                    <OutcomeIdField
                                        id={outcome.id}
                                        others={node.outcomes.filter((_, j) => j !== i).map((o) => o.id)}
                                        onCommit={(id) => set({ ...outcome, id })}
                                    />
                                </div>
                                <RemoveButton label={`Remove outcome ${outcome.id}`} onClick={() => onChange({ ...node, outcomes: removeAt(node.outcomes, i) })} />
                            </div>
                            <Field label="When"><Input className="h-8" value={outcome.when} onChange={(e) => set({ ...outcome, when: e.target.value })} /></Field>
                            <Field label="Line said when taken without the AI">
                                <Input
                                    className="h-8"
                                    aria-label={`Outcome ${outcome.id} line`}
                                    value={outcome.line ?? ""}
                                    onChange={(e) => {
                                        const { line: _line, ...rest } = outcome;
                                        set(e.target.value ? { ...rest, line: e.target.value } : rest);
                                    }}
                                />
                            </Field>
                            <Field label="Item that takes it without the AI">
                                <Input
                                    className="h-8"
                                    aria-label={`Outcome ${outcome.id} item`}
                                    placeholder="item id"
                                    value={outcome.useItem ?? ""}
                                    onChange={(e) => {
                                        const { useItem: _useItem, ...rest } = outcome;
                                        set(e.target.value ? { ...rest, useItem: e.target.value } : rest);
                                    }}
                                />
                            </Field>
                            <Field label="Effects"><EffectList refs={refs} value={outcome.effects} onChange={(effects) => set({ ...outcome, effects })} /></Field>
                            <NextField label={`Outcome ${outcome.id} next`} value={outcome.next} nodeIds={nodeIds} onChange={(next) => set({ ...outcome, next })} />
                        </fieldset>
                    );
                })}
            </div>
            <label className="flex items-center gap-2 text-sm">
                <input
                    type="checkbox"
                    checked={node.fallback !== undefined}
                    onChange={(e) => {
                        const { fallback: _fallback, ...rest } = node;
                        onChange(e.target.checked ? { ...rest, fallback: { effects: [], next: null } } : rest);
                    }}
                />
                Has a fallback outcome
            </label>
            {node.fallback && (
                <fieldset className="space-y-2 rounded-md border border-border p-2">
                    <Field label="Fallback line (said when the AI can't answer)">
                        <Input
                            className="h-8"
                            aria-label="Fallback line"
                            value={node.fallback.line ?? ""}
                            onChange={(e) => {
                                const { line: _line, ...rest } = node.fallback!;
                                onChange({ ...node, fallback: e.target.value ? { ...rest, line: e.target.value } : rest });
                            }}
                        />
                    </Field>
                    <Field label="Fallback effects"><EffectList refs={refs} value={node.fallback.effects} onChange={(effects) => onChange({ ...node, fallback: { ...node.fallback!, effects } })} /></Field>
                    <NextField
                        label="Fallback next"
                        value={node.fallback.next}
                        nodeIds={nodeIds}
                        onChange={(next) => onChange({ ...node, fallback: { ...node.fallback!, next } })}
                    />
                </fieldset>
            )}
            <Field label="Canned line"><Textarea rows={2} {...text("canned")} /></Field>
            <TurnLimitField value={node.turnLimit} onChange={(turnLimit) => onChange({ ...node, turnLimit })} />
        </>
    );
}

/** An outcome's id commits on blur, so a half-typed id is not saved; the fallback's name and a sibling's id are refused. */
function OutcomeIdField({ id, others, onCommit }: { id: string; others: string[]; onCommit: (id: string) => void }) {
    const [text, setText] = useState(id);
    const [lastId, setLastId] = useState(id);
    const [error, setError] = useState<string | null>(null);
    const errorId = useId();
    if (id !== lastId) {
        setLastId(id);
        setText(id);
        setError(null);
    }
    const commit = () => {
        const problem = idProblem(text) ?? outcomeIdClash(text, others);
        setError(problem);
        if (!problem && text !== id) onCommit(text);
    };
    return (
        <Field label="Outcome id">
            <Input
                value={text}
                className="h-8"
                aria-invalid={error !== null || undefined}
                aria-errormessage={error ? errorId : undefined}
                onChange={(e) => setText(e.target.value)}
                onBlur={commit}
            />
            {error && <span id={errorId} className="block mt-1 text-xs text-danger">{error}</span>}
        </Field>
    );
}

/** The selected node's fields, keyed by its id; text and rules commit as they are edited, ids when the field is left. */
export function NodePanel({ node, nodeIds, characterIds, refs = EMPTY_REFS, isEntry, problems, onChange, onRename, onSetEntry, onDelete }: NodePanelProps) {
    const speakers = useId();

    const fields = (() => {
        switch (node.type) {
            case "line":
                return (
                    <>
                        <Field label="Speaker">
                            <Input list={speakers} value={node.speaker} className="h-8" onChange={(e) => onChange({ ...node, speaker: e.target.value })} />
                            <datalist id={speakers}>
                                {characterIds.map((id) => <option key={id} value={id} />)}
                            </datalist>
                        </Field>
                        <Field label="Text">
                            <Textarea rows={3} value={node.text} onChange={(e) => onChange({ ...node, text: e.target.value })} />
                            <span className="block mt-1 text-[11px] text-text-muted">{"{protagonist}"} stands for the protagonist&apos;s name; {"{band}"} stands for the band&apos;s name (or &ldquo;the band&rdquo;).</span>
                        </Field>
                        <NextField label="Next" value={node.next} nodeIds={nodeIds} onChange={(next) => onChange({ ...node, next })} />
                        <div className="flex gap-2">
                            {(["gesture", "mood"] as const).map((key) => (
                                <div key={key} className="flex-1">
                                    <Field label={key === "gesture" ? "Gesture (as it says it)" : "Mood"}>
                                        <select
                                            aria-label={key === "gesture" ? "Line gesture" : "Line mood"}
                                            value={node[key] ?? ""}
                                            onChange={(e) => {
                                                const { [key]: _old, ...rest } = node;
                                                onChange(e.target.value ? { ...rest, [key]: e.target.value } : rest);
                                            }}
                                            className="h-8 w-full rounded-md border border-border bg-surface-raised px-2 text-sm text-text-primary focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent/50"
                                        >
                                            <option value="">{key === "gesture" ? "(by its mood, else a beat)" : "(none)"}</option>
                                            {(key === "gesture" ? GESTURES : MOODS).map((name) => <option key={name} value={name}>{name}</option>)}
                                        </select>
                                    </Field>
                                </div>
                            ))}
                        </div>
                    </>
                );
            case "choice":
                return (
                    <div className="space-y-2">
                        <ListHeading label="Options" onAdd={() => onChange({ ...node, options: [...node.options, { text: "", next: null }] })} />
                        {node.options.map((option, i) => {
                            const set = (changed: typeof option) => onChange({ ...node, options: replaceAt(node.options, i, changed) });
                            return (
                                <fieldset key={i} className="space-y-2 rounded-md border border-border p-2">
                                    <div className="flex items-end gap-1">
                                        <div className="flex-1">
                                            <Field label={`Option ${i + 1}`}>
                                                <Input className="h-8" value={option.text} onChange={(e) => set({ ...option, text: e.target.value })} />
                                            </Field>
                                        </div>
                                        <RemoveButton label={`Remove option ${i + 1}`} onClick={() => onChange({ ...node, options: removeAt(node.options, i) })} />
                                    </div>
                                    <Field label="Shown when">
                                        <ConditionList
                                            refs={refs}
                                            value={option.when ?? []}
                                            onChange={(when) => {
                                                const { when: _when, ...rest } = option;
                                                set(when.length ? { ...rest, when } : rest);
                                            }}
                                        />
                                    </Field>
                                    <NextField label={`Option ${i + 1} next`} value={option.next} nodeIds={nodeIds} onChange={(next) => set({ ...option, next })} />
                                </fieldset>
                            );
                        })}
                    </div>
                );
            case "action":
                return (
                    <>
                        <Field label="Effects"><EffectList refs={refs} value={node.effects} onChange={(effects) => onChange({ ...node, effects })} /></Field>
                        <NextField label="Next" value={node.next} nodeIds={nodeIds} onChange={(next) => onChange({ ...node, next })} />
                    </>
                );
            case "branch":
                return (
                    <>
                        <Field label="If"><ConditionList refs={refs} value={node.if} onChange={(conditions) => onChange({ ...node, if: conditions })} /></Field>
                        <NextField label="Then" value={node.then} nodeIds={nodeIds} onChange={(then) => onChange({ ...node, then })} />
                        <NextField label="Else" value={node.else} nodeIds={nodeIds} onChange={(next) => onChange({ ...node, else: next })} />
                    </>
                );
            case "improv":
                return <ImprovFields node={node} nodeIds={nodeIds} refs={refs} onChange={onChange} />;
        }
    })();

    return (
        <div className="space-y-3 text-sm" data-testid="conversation-node-panel">
            <div className="flex items-center justify-between gap-2">
                <span className="tag-pill text-accent">{TYPE_LABELS[node.type]}</span>
                {isEntry ? (
                    <span className="text-xs text-text-muted">Entry node</span>
                ) : (
                    <Button variant="outline" size="sm" className="h-7 text-xs" onClick={onSetEntry}>Start here</Button>
                )}
            </div>
            <IdField id={node.id} onRename={onRename} />
            {problems.length > 0 && (
                <ul role="alert" className="space-y-1 text-xs text-danger">
                    {problems.map((problem) => <li key={problem}>{problem}</li>)}
                </ul>
            )}
            {fields}
            {node.type !== "improv" && (
                <Field label="From here on, plays">
                    <PlaySelect
                        label="From here on, plays"
                        value={node.play}
                        none="as before"
                        onChange={(play) => {
                            const { play: _old, ...rest } = node;
                            onChange((play === undefined ? rest : { ...rest, play }) as DialogueNode);
                        }}
                    />
                </Field>
            )}
            <Button
                variant="ghost"
                size="sm"
                className="w-full text-danger hover:text-danger-hover hover:bg-danger/10"
                onClick={onDelete}
            >
                <Trash2 className="h-4 w-4 mr-1.5" />
                Delete node
            </Button>
        </div>
    );
}
