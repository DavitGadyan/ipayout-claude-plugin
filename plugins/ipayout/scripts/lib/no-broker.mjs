// Preloaded into Microsoft's Azure DevOps MCP server on Windows (NODE_OPTIONS --import, set by scripts/ado-mcp.mjs).
//
// Why: for the sign-in the server first tries the Windows account broker (an account pop-up), and only when that
// returns an error does it open the normal browser sign-in. The pop-up often stays hidden behind Claude, and the
// server then waits forever without a message (seen on Windows with ipayout 5.6.3 and 5.7.1).
// What: the broker comes from one optional module, loaded in one place (dist/oauth.js:
// `await import("@azure/msal-node-extensions")`). Making that module unavailable sends the server down its own,
// built-in fallback: the browser sign-in. Nothing else in the server is changed, and nothing is changed when the
// specifier does not match (a future server version without that import keeps working as before).
import * as nodeModule from "node:module";

const BROKER = "@azure/msal-node-extensions";
const MESSAGE = `ipayout: ${BROKER} disabled so the Microsoft sign-in opens in the browser`;

if (typeof nodeModule.registerHooks === "function") {
  // Node 22.15+ / 23.5+: synchronous, in-thread hooks
  nodeModule.registerHooks({
    resolve(specifier, context, nextResolve) {
      if (specifier === BROKER) throw Object.assign(new Error(MESSAGE), { code: "ERR_MODULE_NOT_FOUND" });
      return nextResolve(specifier, context);
    },
  });
} else if (typeof nodeModule.register === "function") {
  // Node 20.6+: hooks run in a separate module
  const hooks = `export async function resolve(specifier, context, nextResolve) {
    if (specifier === ${JSON.stringify(BROKER)}) throw Object.assign(new Error(${JSON.stringify(MESSAGE)}), { code: "ERR_MODULE_NOT_FOUND" });
    return nextResolve(specifier, context);
  }`;
  nodeModule.register(`data:text/javascript,${encodeURIComponent(hooks)}`);
}
