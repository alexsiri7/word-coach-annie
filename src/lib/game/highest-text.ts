/** A highest condition in words: "looks is the highest of music, looks, online, lyrics". */
export function highestText({ highest, among }: { highest: string; among: string[] }, name: (id: string) => string = (id) => id): string {
    return `${name(highest)} is the highest of ${among.map(name).join(", ")}`;
}
