/**
 * Shared Pyodide prompt renderer used by both the browser Web Worker and Node acceptance tests.
 * `base` is the URL base (browser: "/punland-prompt/") or directory path/file URL (Node) holding
 * the Pyodide runtime, pydantic wheels, backend.json, and driver.py.
 */

const isNode = typeof process !== "undefined" && Boolean(process.versions?.node);

async function loadAssets(base) {
    if (isNode) {
        const [{ readFile }, { join }, { fileURLToPath, pathToFileURL }] = await Promise.all([
            import("node:fs/promises"),
            import("node:path"),
            import("node:url"),
        ]);
        const dir = base.startsWith("file://") ? fileURLToPath(base) : base;
        const { loadPyodide } = await import(pathToFileURL(join(dir, "pyodide.mjs")).href);
        const [pyodide, backendText, driverText] = await Promise.all([
            loadPyodide({ indexURL: dir }),
            readFile(join(dir, "backend.json"), "utf8"),
            readFile(join(dir, "driver.py"), "utf8"),
        ]);
        return { pyodide, backend: JSON.parse(backendText), driverText };
    }
    const baseUrl = base.endsWith("/") ? base : `${base}/`;
    const { loadPyodide } = await import(/* webpackIgnore: true */ `${baseUrl}pyodide.mjs`);
    const [pyodide, backendRes, driverRes] = await Promise.all([
        loadPyodide({ indexURL: baseUrl }),
        fetch(`${baseUrl}backend.json`),
        fetch(`${baseUrl}driver.py`),
    ]);
    if (!backendRes.ok) throw new Error(`Failed to load backend.json (HTTP ${backendRes.status})`);
    if (!driverRes.ok) throw new Error(`Failed to load driver.py (HTTP ${driverRes.status})`);
    const [backend, driverText] = await Promise.all([backendRes.json(), driverRes.text()]);
    return { pyodide, backend, driverText };
}

export async function createRenderer(base) {
    const { pyodide, backend, driverText } = await loadAssets(base);
    await pyodide.loadPackage(["pydantic"], { messageCallback() {} });

    pyodide.FS.mkdirTree("/app/punland_api");
    pyodide.FS.writeFile("/app/punland_api/__init__.py", "");
    for (const [name, source] of Object.entries(backend)) {
        pyodide.FS.writeFile(`/app/punland_api/${name}`, source);
    }
    pyodide.runPython(driverText);

    const renderFn = pyodide.globals.get("render");
    let queue = Promise.resolve();

    return {
        render({ files, character, facts, reply }) {
            const task = queue.then(async () => {
                const jsonText = await renderFn(
                    JSON.stringify({ files }),
                    character,
                    JSON.stringify(facts),
                    typeof reply === "string" && reply.trim() ? reply : undefined,
                );
                return JSON.parse(jsonText);
            });
            queue = task.catch(() => {});
            return task;
        },
    };
}
