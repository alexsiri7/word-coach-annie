"use client";

import { useEffect, useRef } from "react";
import { fieldPrefixes } from "@/lib/game/field-path";

/**
 * Opening the exact field a linter finding names (issue 1822). Editors mark the parts of their
 * forms with `data-field` set to the path the linter writes for them (`fieldProps`); a finding's
 * link carries its field (`findingHref`), and the editor scrolls to the most precise part it marks
 * and highlights it for a moment. A field no part is marked for just leaves the object open.
 */

const HIGHLIGHT = ["ring-2", "ring-accent", "ring-offset-2", "ring-offset-surface", "rounded-md"];
const HIGHLIGHT_MS = 2500;

/** The attribute that marks a part of a form as the place of a field. */
export function fieldProps(field: string | undefined): { "data-field"?: string } {
    return field === undefined ? {} : { "data-field": field };
}

/** The part of `root` marked for the field, or for the nearest path above it. */
export function findField(root: ParentNode, field: string): HTMLElement | null {
    const marked = [...root.querySelectorAll<HTMLElement>("[data-field]")];
    for (const path of fieldPrefixes(field)) {
        const found = marked.find((el) => el.getAttribute("data-field") === path);
        if (found) return found;
    }
    return null;
}

/** Scrolls to a part of a form, focuses its first input and highlights it for a moment. */
export function showField(el: HTMLElement): void {
    el.scrollIntoView?.({ block: "center", behavior: "smooth" });
    const input = el.matches("input, select, textarea") ? el : el.querySelector<HTMLElement>("input, select, textarea");
    input?.focus({ preventScroll: true });
    el.classList.add(...HIGHLIGHT);
    el.setAttribute("data-field-highlight", "");
    window.setTimeout(() => {
        el.classList.remove(...HIGHLIGHT);
        el.removeAttribute("data-field-highlight");
    }, HIGHLIGHT_MS);
}

/**
 * Once `ready` (the object the field is in is on show), shows the part of the page marked for
 * `field`, once per field.
 */
export function useFieldFocus(field: string | null | undefined, ready: boolean): void {
    const shown = useRef<string | null>(null);
    useEffect(() => {
        if (!field || !ready || shown.current === field) return;
        shown.current = field;
        const el = findField(document, field);
        if (el) showField(el);
    }, [field, ready]);
}
