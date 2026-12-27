/**
 * How siblings are ordered in the outline: pure functions over the ids of one
 * parent's children, in order. An index follows `Array.prototype.splice`: past
 * the end appends, and a negative one counts back from the end.
 */

export function removeFrom(ids: readonly string[], id: string): string[] {
  return ids.filter((other) => other !== id);
}

export function insertAt(ids: readonly string[], id: string, index: number): string[] {
  const result = [...ids];
  result.splice(index, 0, id);
  return result;
}

/** `index` is the position among the other siblings, once `id` is taken out. */
export function moveWithin(ids: readonly string[], id: string, index: number): string[] {
  return insertAt(removeFrom(ids, id), id, index);
}

export function orderIndexWrites(ids: readonly string[]): { id: string; orderIndex: number }[] {
  return ids.map((id, orderIndex) => ({ id, orderIndex }));
}
