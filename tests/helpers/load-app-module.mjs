import { readFile, access } from "node:fs/promises";
import path from "node:path";
import { createRequire } from "node:module";
import { fileURLToPath } from "node:url";
import vm from "node:vm";

const root = fileURLToPath(new URL("../../", import.meta.url));
const require = createRequire(new URL("../../package.json", import.meta.url));

// Exercise original application modules, including Next aliases, without a server or DB.
export async function loadAppModule(entry, { mocks = {}, globals = {} } = {}) {
  const context = vm.createContext({ console, Blob, Buffer, TextEncoder, TextDecoder, ...globals });
  const cache = new Map();
  async function load(specifier, parent = path.join(root, "package.json")) {
    const local = specifier.startsWith(".") || specifier.startsWith("@/") || path.isAbsolute(specifier);
    if (!local || Object.hasOwn(mocks, specifier)) {
      if (cache.has(specifier)) return cache.get(specifier);
      const value = Object.hasOwn(mocks, specifier) ? mocks[specifier] : require(specifier);
      const exports = { ...value, default: value.default ?? value };
      const loadedModule = new vm.SyntheticModule(Object.keys(exports), function () {
        for (const [name, item] of Object.entries(exports)) this.setExport(name, item);
      }, { context });
      cache.set(specifier, loadedModule);
      return loadedModule;
    }
    const base = specifier.startsWith("@/") ? path.join(root, specifier.slice(2)) : path.resolve(path.dirname(parent), specifier);
    let filename;
    for (const candidate of [base, `${base}.js`, `${base}.jsx`]) {
      try { await access(candidate); filename = candidate; break; } catch { /* Try the next extension. */ }
    }
    if (!filename) throw new Error(`Module not found: ${specifier}`);
    if (cache.has(filename)) return cache.get(filename);
    const loadedModule = new vm.SourceTextModule(await readFile(filename, "utf8"), { context, identifier: filename });
    cache.set(filename, loadedModule);
    return loadedModule;
  }
  const loadedModule = await load(path.join(root, entry));
  // Link the graph once: shared dependencies reached through multiple imports
  // must not be linked concurrently by separate recursive calls.
  await loadedModule.link((child, parent) => load(child, parent.identifier));
  await loadedModule.evaluate();
  return loadedModule.namespace;
}
