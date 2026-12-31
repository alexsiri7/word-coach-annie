import { createRenderer } from "./renderer.mjs";

const rendererPromise = createRenderer(new URL("./", import.meta.url).href);

self.onmessage = async (event) => {
    const { id, type, payload } = event.data ?? {};
    if (type !== "render") return;
    try {
        const renderer = await rendererPromise;
        const result = await renderer.render(payload);
        self.postMessage({ id, ok: true, result });
    } catch (error) {
        self.postMessage({
            id,
            ok: false,
            error: error instanceof Error ? error.message : String(error),
        });
    }
};
