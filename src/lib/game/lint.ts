import { engineFindings } from "@/lib/game/engine";
import { analyseGame, type Rule } from "@/lib/game/lint/analysis";
import { castRules } from "@/lib/game/lint/cast-rules";
import { dealRules } from "@/lib/game/lint/deal-rules";
import { createReport, mergeEngineFindings, sortFindings, type LintResult } from "@/lib/game/lint/finding";
import { progressRules } from "@/lib/game/lint/progress-rules";
import { referenceRules } from "@/lib/game/lint/reference-rules";
import { roomRules } from "@/lib/game/lint/room-rules";
import { stagingRules } from "@/lib/game/lint/staging-rules";
import type { ModelIndex } from "@/lib/game/model-index";
import type { GameObjectEntry } from "@/schemas/game-objects";

export type { Finding, LintResult, ObjectRef } from "@/lib/game/lint/finding";


/**
 * The game linter (openspec/specs/game-linter): checks a whole game's data and reports what a
 * player would trip over. A pure function of the game's objects, so the app, the MCP tools and
 * the export all report the same findings.
 *
 * Rule: lint reasons only about objects the export emits. Annie-only planning objects such as
 * puzzles never appear in the exported bundle (bundle.ts), so they do not act as triggers and do
 * not count toward reachability, softlocks, or whether a flag or item is used.
 */

export interface LintOptions {
    /** The model files the game ships, when fetched: a model whose file is not among them is an error. */
    modelIndex?: ModelIndex | null;
}

const RULES: Rule[] = [...referenceRules, ...stagingRules, ...roomRules, ...dealRules, ...progressRules, ...castRules];

export function lintGame(entries: GameObjectEntry[], options: LintOptions = {}): LintResult {
    const analysis = analyseGame(entries, options.modelIndex);
    const { report, errors, warnings } = createReport();
    for (const rule of RULES) rule(analysis, report);
    mergeEngineFindings({ errors, warnings }, engineFindings(entries));
    return { errors: sortFindings(errors), warnings: sortFindings(warnings) };
}
