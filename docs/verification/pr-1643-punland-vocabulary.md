# PR #1643: condition/effect vocabulary vs. the Punland engine

Round 3's review (`<!-- archon-review-report -->`, reviewed commit `f0fe23ce`) left this PR
`ready: false` / `action: needs_human` for one reason only: Steering 1 — the design doc
`claude/punland-game-engine-spec.md` §1-2 in the external Lachesis Project, which issue #1502
names as the source of truth for the condition/effect vocabulary and the "a puzzle holds no
logic of its own" invariant — was unreachable from every review node's checkout across all
three rounds (`find . -iname "*punland*" -o -iname "*lachesis*"` finds nothing inside this
repo). No review node could confirm or deny a match.

Issue #1502 itself, though, names a second, directly accessible source for the same
constraint: *"see `docs/ARCHITECTURE.md` section 4 in alexsiri7/punland"*. That repo is
checked out locally on this machine (`alexsiri7/punland`, a sibling checkout outside this
repo's worktree, so the review sandbox — scoped to this repo's own checkout — had no path to
it either). This note verifies the PR's vocabulary against it directly.

## What was compared

- `alexsiri7/punland`, `docs/ARCHITECTURE.md` §4 ("Rules (`rules/`): commands, events,
  interactions") — the doc issue #1502 cites.
- `alexsiri7/punland`, `frontend/src/domain/content.ts` — the actual `Condition`/`Effect`
  TypeScript types the engine runs, which §4 is describing.
- Both read at `alexsiri7/punland` HEAD `7b818556` (branch tip at the time of this check);
  `content.ts`'s last change on this point, `e727d714`, predates it.
- `word-coach-annie` PR #1643, `src/schemas/game-objects.ts`, head commit `f0fe23ce` (the
  commit round 3 reviewed; unchanged since).

## Result: exact match

**Condition names**, in order:

| Punland (`content.ts` / `ARCHITECTURE.md` §4) | PR #1643 (`CONDITION_NAMES`) |
|---|---|
| `has, pickedUp, gathered, flag, stat, act, goal, visited, world, not` | `has, pickedUp, gathered, flag, stat, act, goal, visited, world, not` |

**Effect names**, in order:

| Punland | PR #1643 (`EFFECT_NAMES`) |
|---|---|
| `say, goTo, goBack, wait, pickUp, give, take, gather, set, talk, changeStat, reachGoal` | `say, goTo, goBack, wait, pickUp, give, take, gather, set, talk, changeStat, reachGoal` |

**Verbs**: Punland `['look', 'use', 'talk', 'pickup', 'go']` — PR `VERBS` identical.

**Field shapes**, name and payload, checked one by one against `content.ts`'s
`Condition`/`Effect` union (PR's branded `Id`/`Name` strings stand in for Punland's
branded `ItemId`/`StatId`/etc., which the PR's checkout can't import, by design — see the
schema's own header comment):

- `has`/`pickedUp`/`act`/`goal`/`visited`/`world`: single id field — matches.
- `gathered`/`gather`: single plain string (not a branded id in Punland either) — matches.
- `flag`: `{ flag, is? }`, `is` a `boolean | number | string` — matches (`FlagValue` in the
  PR is the same union).
- `stat`: `{ stat, atLeast: number }` — matches.
- `not`: `{ not: Condition }`, recursive — matches.
- `say`: `{ say: string, by?: id }` — matches.
- `goTo`: `{ goTo: id, at?: FloorPoint }` — matches.
- `goBack`: `{ goBack: true }` — matches.
- `wait`: `{ wait: number }` — matches (the PR additionally requires `>= 0`; Punland's own
  comment reads "ms", so a negative wait isn't a case the engine gives meaning to either way
  — stricter, not a divergence).
- `pickUp`/`give`/`take`: single id field — matches.
- `set`: `{ set: string, to: FlagValue }` — matches.
- `talk`: `{ talk: id }` — matches.
- `changeStat`: `{ changeStat: id, by: number }` — matches.
- `reachGoal`: `{ reachGoal: id }` — matches.

No field, name, or ordering difference found in either direction (nothing in Punland's
vocabulary is missing from the PR's, and nothing in the PR's is absent from Punland's).

Issue #1502's own body independently restates the same two lists, in the same order, as the
constraint text — a third, independent confirmation that lines up with both of the above.

## The second half of Steering 1: "a puzzle holds no logic of its own"

Punland's engine (`content.ts`, `rules/apply.ts`) has no `Puzzle` concept at all (checked by
grep across `frontend/` and `backend/`) — a puzzle is purely an Annie-side authoring
convenience for grouping `requires`/`solvedWhen`/`grants`. The PR's `Puzzle` schema
(`src/schemas/game-objects.ts`) defines exactly that: `requires: Conditions`,
`solvedWhen: ConditionSchema`, `grants: Effects` — no field outside the already-verified
condition/effect vocabulary above. There is no engine-side doc to diverge from on this point
since the engine doesn't model puzzles; the invariant is about the Annie-side schema not
inventing new semantics, which round 1-2's code review already judged `met` on direct
code-path grounds, unrelated to Steering 1's doc-reachability gap.

## Conclusion

Steering 1 is **met**: the condition/effect vocabulary this PR implements is byte-for-byte
the Punland engine's, cross-checked against the engine's actual source, its own architecture
doc (the specific source issue #1502 names), and the issue's own restated constraint text —
three independent, mutually-agreeing sources, none of them the unreachable Lachesis Project
doc. The gap rounds 1-3 hit was a reachability limit of the review sandbox (scoped to this
repo's checkout, which has no path to a sibling repo on the same machine), not a question
whose answer was genuinely unknown or in dispute.
