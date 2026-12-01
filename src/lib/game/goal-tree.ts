import type { Goal, Path } from "@/schemas/game-objects";

/**
 * An act's goals are a tree (punland issue 188): a goal may hold child goals, and a parent is
 * reached once all its children are. A goal is placed by its index at each level, `[0, 2]` being
 * the first goal's third child.
 */
export type GoalIndex = readonly number[];

/** What a tree is walked by, so the API's goals walk as the schema's do. */
type GoalNode = { id: string; goals?: GoalNode[] };

export interface PlacedGoal<G extends GoalNode = Goal> {
    goal: G;
    index: GoalIndex;
    /** Its path in the act, e.g. `["goals", 0, "goals", 2]`. */
    path: Path;
    /** The goals above it, nearest last. */
    parents: G[];
}

/** Every goal of a tree, each before its children, in the order the act lists them. */
export function goalTree<G extends GoalNode & { goals?: G[] }>(goals: readonly G[], parents: G[] = [], index: GoalIndex = []): PlacedGoal<G>[] {
    return goals.flatMap((goal, i) => {
        const at = [...index, i];
        const placed: PlacedGoal<G> = { goal, index: at, path: at.flatMap((n) => ["goals", n]), parents };
        return [placed, ...goalTree(goal.goals ?? [], [...parents, goal], at)];
    });
}

/** A goal with these children, without a `goals` key when there are none. */
function withChildren(goal: Goal, goals: Goal[]): Goal {
    const { goals: _old, ...rest } = goal;
    return goals.length ? { ...rest, goals } : rest;
}

/** The tree with the children of the goal at `parent` (the top level for `[]`) changed by `change`. */
function changeChildren(goals: Goal[], parent: GoalIndex, change: (children: Goal[]) => Goal[]): Goal[] {
    if (parent.length === 0) return change(goals);
    const [i, ...rest] = parent;
    return goals.map((goal, j) => (j === i ? withChildren(goal, changeChildren(goal.goals ?? [], rest, change)) : goal));
}

const parentOf = (at: GoalIndex) => at.slice(0, -1);
const last = (at: GoalIndex) => at[at.length - 1];

export function replaceGoal(goals: Goal[], at: GoalIndex, goal: Goal): Goal[] {
    return changeChildren(goals, parentOf(at), (siblings) => siblings.map((g, j) => (j === last(at) ? goal : g)));
}

/** Removes a goal and its children. */
export function removeGoal(goals: Goal[], at: GoalIndex): Goal[] {
    return changeChildren(goals, parentOf(at), (siblings) => siblings.filter((_, j) => j !== last(at)));
}

/** Adds a goal as the last child of the goal at `parent`, or at the top level for `[]`. */
export function addChildGoal(goals: Goal[], parent: GoalIndex, goal: Goal): Goal[] {
    return changeChildren(goals, parent, (children) => [...children, goal]);
}

/** Swaps a goal with its sibling `by` places away (-1 up, 1 down); a move past either end changes nothing. */
export function moveGoal(goals: Goal[], at: GoalIndex, by: -1 | 1): Goal[] {
    return changeChildren(goals, parentOf(at), (siblings) => {
        const from = last(at);
        const to = from + by;
        if (to < 0 || to >= siblings.length) return siblings;
        const next = [...siblings];
        [next[from], next[to]] = [next[to], next[from]];
        return next;
    });
}

/** Makes a goal the last child of the sibling above it; the first of its siblings stays. */
export function indentGoal(goals: Goal[], at: GoalIndex): Goal[] {
    const i = last(at);
    if (i === 0) return goals;
    return changeChildren(goals, parentOf(at), (siblings) => {
        const above = siblings[i - 1];
        const next = siblings.filter((_, j) => j !== i);
        next[i - 1] = withChildren(above, [...(above.goals ?? []), siblings[i]]);
        return next;
    });
}

/** Makes a goal the sibling just after its parent; a top-level goal stays. */
export function outdentGoal(goals: Goal[], at: GoalIndex): Goal[] {
    if (at.length < 2) return goals;
    const parent = parentOf(at);
    const goal = at.slice(1).reduce((above, i) => (above.goals ?? [])[i], goals[at[0]]);
    const withoutIt = removeGoal(goals, at);
    return changeChildren(withoutIt, parentOf(parent), (siblings) => [...siblings.slice(0, last(parent) + 1), goal, ...siblings.slice(last(parent) + 1)]);
}

/** A goal id neither the tree nor `alsoTaken` uses yet: goal-1, goal-2, … */
export function freshGoalId(goals: readonly Goal[], alsoTaken: readonly string[] = []): string {
    const taken = new Set([...goalTree(goals).map((p) => p.goal.id), ...alsoTaken]);
    let n = taken.size + 1;
    while (taken.has(`goal-${n}`)) n++;
    return `goal-${n}`;
}
