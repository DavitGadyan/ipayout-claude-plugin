// Preloaded into Microsoft's Azure DevOps MCP server (NODE_OPTIONS --import, set by scripts/ado-mcp.mjs).
//
// Why: the server has no tool for board columns, and its sign-in token never leaves its process. To add the board
// column tools without a second sign-in, the server's own `import { configureAllTools } from "./tools.js"` (in
// dist/index.js) gets a small module next to it that imports the real tools.js and zod statically (so the server's
// own import order, including its import cycles, stays exactly as it was) and wraps configureAllTools with
// lib/ado-boards.mjs: the real function runs unchanged, then the two board column tools are added with the server's
// own connection. Nothing else is changed; other programs (npx, npm) never import that file; a future server version
// without that import keeps working as before (just without the board tools).
import * as nodeModule from "node:module";

const SHIM = new URL("./ado-boards.mjs", import.meta.url).href;
const ENTRY = "/@azure-devops/mcp/dist/index.js";
const TAG = "?ipayout-boards";
// the module that stands in for dist/tools.js; it lives at tools.js's own URL (+ TAG), so "zod" resolves from there
const source = (realUrl) => [
  `import { configureAllTools as serverConfigureAllTools } from ${JSON.stringify(realUrl)};`,
  `import { z } from "zod";`,
  `import { withBoardTools } from ${JSON.stringify(SHIM)};`,
  `export const configureAllTools = withBoardTools(serverConfigureAllTools, z);`,
].join("\n");

if (typeof nodeModule.registerHooks === "function") {
  // Node 22.15+ / 23.5+: synchronous, in-thread hooks
  nodeModule.registerHooks({
    resolve(specifier, context, nextResolve) {
      if (specifier === "./tools.js" && String(context.parentURL || "").endsWith(ENTRY)) {
        return { url: nextResolve(specifier, context).url + TAG, format: "module", shortCircuit: true };
      }
      return nextResolve(specifier, context);
    },
    load(url, context, nextLoad) {
      if (url.endsWith(TAG)) return { format: "module", source: source(url.slice(0, -TAG.length)), shortCircuit: true };
      return nextLoad(url, context);
    },
  });
} else if (typeof nodeModule.register === "function") {
  // Node 20.6+: hooks run in a separate module
  const hooks = `const SHIM = ${JSON.stringify(SHIM)}, ENTRY = ${JSON.stringify(ENTRY)}, TAG = ${JSON.stringify(TAG)};
  const source = ${source.toString()};
  export async function resolve(specifier, context, nextResolve) {
    if (specifier === "./tools.js" && String(context.parentURL || "").endsWith(ENTRY)) {
      return { url: (await nextResolve(specifier, context)).url + TAG, format: "module", shortCircuit: true };
    }
    return nextResolve(specifier, context);
  }
  export async function load(url, context, nextLoad) {
    if (url.endsWith(TAG)) return { format: "module", source: source(url.slice(0, -TAG.length)), shortCircuit: true };
    return nextLoad(url, context);
  }`;
  nodeModule.register(`data:text/javascript,${encodeURIComponent(hooks)}`);
}
