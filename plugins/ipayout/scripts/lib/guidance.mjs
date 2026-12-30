// What the user sees when something is not right — ONE catalogue, in code, tested. Hooks show the text to the user
// (systemMessage) and give Claude a fixed instruction (additionalContext), so the guidance does not depend on how a
// model words it, and every slip ends with one plain action, a "Done" click and a retry.
//
// Entry: { who, where, say, help[], ask, retry, escalate, vars }
//   who   "user"   → the user is shown `say` (systemMessage); Claude follows `claude` (additionalContext)
//         "claude" → Claude only: `say` is an instruction Claude carries out itself (no user action)
//   where "outside" → the user acts outside Claude Code (browser, admin): Claude asks Done / Help me / …
//         "inside"  → the user acts IN Claude Code (/chrome, /mcp, Configure, restart): a question dialog would block
//                     that, so Claude ends its turn and continues when the user says "done"
//         "info"    → nothing to do now (a fact and what Claude does instead); Claude continues
//         "answer"  → the user tells Claude a value (e.g. the organization): Claude offers what it found on this
//                     computer as options (the user can type another) and saves the answer with a factory tool
//   ask   { question, options: [OPTIONS keys] } (outside only)
//   retry what Claude does after "Done" (or "done" typed)
//   escalate { after: n, to: code } — the nth time the same code comes back, show `to` instead
// No dependencies (hooks import it); no company values.

export const OPTIONS = {
  done: { label: "Done", description: "I did it — try again" },
  help: { label: "Help me", description: "Show me step by step" },
  "use-ado": { label: "Use Microsoft sign-in instead", description: "Skip the browser for now (one more sign-in)" },
  stop: { label: "Stop for now", description: "I'll come back to it later" },
};

// values that fill {placeholders} when the caller does not know them
const DEFAULTS = {
  url: "https://dev.azure.com/<your organization>", org: "your organization", account: "another account",
  project: "the project", browserAccount: "the browser's account", adoAccount: "another account", value: "",
  corrected: "", command: "the command", browser: "your browser", types: "Issue, User Story, Product Backlog Item, Bug, Task",
};

/** How to install the prerequisites and restart Claude on each operating system (win32, darwin, else Linux). */
export function platformGuide(platform = process.platform) {
  if (platform === "win32") return {
    name: "Windows", shell: "PowerShell",
    install: { node: "winget install --id OpenJS.NodeJS.LTS --exact --source winget", git: "winget install --id Git.Git --exact --source winget" },
    restart: "Then restart Claude so it finds the new programs: desktop app — right-click the Claude icon near the clock → Quit (closing the window is not enough) and open it again; terminal or VS Code — close it and open a new one.",
  };
  if (platform === "darwin") return {
    name: "macOS", shell: "Terminal (zsh)",
    install: { node: "brew install node   (or the macOS installer from https://nodejs.org)", git: "xcode-select --install   (or: brew install git)" },
    restart: "Then restart Claude so it finds the new programs: desktop app — Claude menu → Quit (Cmd+Q) and open it again; terminal or VS Code — close it and open a new one.",
  };
  return {
    name: "Linux", shell: "a terminal (bash)",
    install: {
      node: "Node.js 20 or later — Debian/Ubuntu: curl -fsSL https://deb.nodesource.com/setup_22.x | sudo -E bash - && sudo apt-get install -y nodejs · Fedora/RHEL: sudo dnf install -y nodejs (distribution packages can be older than 20: check node --version)",
      git: "Debian/Ubuntu: sudo apt-get install -y git · Fedora/RHEL: sudo dnf install -y git",
    },
    restart: "Then restart Claude Code so it finds the new programs: type /exit, open a new terminal (or restart VS Code) and start claude again.",
  };
}
const RESTART = platformGuide().restart;
const CONFIGURE = "Plugins → ipayout → Configure (terminal: /plugin → ipayout → Configure)";

const outside = (question, options = ["done", "help", "use-ado"]) => ({ question, options });
const ORG_SET = "factory org_set {org: the name the user picked or typed (a pasted address is fine)}; then follow its next";
const ADO_CHECK = "check that tools named mcp__plugin_ipayout_ado__* are available (ToolSearch \"+plugin_ipayout_ado\"); none → factory guidance ado-reconnect; otherwise continue where you were";
const RETRY_READ = "run the same factory browser_read script again, unchanged, in the Azure DevOps tab";

export const CATALOGUE = {
  // ---------------------------------------------------------------- the browser and its Azure DevOps tab (user acts)
  "browser-signin-needed": {
    who: "user", where: "outside", vars: ["url"],
    say: "Azure DevOps wants you to sign in. In the browser tab Claude opened ({url}), sign in with your work account, then click Done.",
    help: ["Find the tab: it is in Claude's tab group in Edge or Chrome (check the taskbar or Dock).", "Use your work account (name@company), not a personal Microsoft account.", "Asked to pick an account? Pick the one for your company.", "Still on the sign-in page after signing in? Close that tab — Claude opens a new one."],
    ask: outside("Signed in to Azure DevOps in the browser?"), retry: RETRY_READ, escalate: { after: 2, to: "browser-still-failing" },
  },
  "browser-wrong-account": {
    who: "user", where: "outside", vars: ["account", "org"],
    say: "Your browser is signed in to Azure DevOps as {account}, and that account cannot open {org}. In the Azure DevOps tab click your picture (top right) → Sign out, sign in with your work account for {org}, then click Done.",
    help: ["Your picture or initials are at the top right of the Azure DevOps page.", "Several company directories? Click your picture → Switch directory → your company.", "Not sure which account has access? Ask your Azure DevOps admin."],
    ask: outside("Signed in with the right account?"), retry: RETRY_READ, escalate: { after: 2, to: "browser-still-failing" },
  },
  "browser-personal-account": {
    who: "user", where: "outside", vars: ["account"],
    say: "Your browser is signed in to Azure DevOps with a personal Microsoft account ({account}). In the Azure DevOps tab click your picture → Sign out, sign in with your work account (name@company), then click Done.",
    help: ["Your picture or initials are at the top right of the Azure DevOps page.", "Work accounts end with your company's domain, not outlook.com, hotmail.com, live.com or gmail.com."],
    ask: outside("Signed in with your work account?"), retry: RETRY_READ, escalate: { after: 2, to: "browser-still-failing" },
  },
  "browser-no-projects": {
    who: "user", where: "outside", vars: ["account", "org"],
    say: "Azure DevOps shows no projects for {account} in {org}. Ask your Azure DevOps admin to add you to the ticket project (or sign in with the account that has access), then click Done.",
    help: ["Admins add people in Project settings → Permissions (or Organization settings → Users).", "Wrong account? Click your picture in the Azure DevOps tab → Sign out, then sign in with your work account."],
    ask: outside("Do you have access now?", ["done", "help", "stop"]), retry: "factory browser_read projects again",
  },
  "project-not-visible": {
    who: "user", where: "outside", vars: ["project", "account"],
    say: "Your account {account} cannot see the project \"{project}\". Ask the project's admin to add you (or sign in with the account that has access), then click Done.",
    help: ["Admins add people in Project settings → Permissions.", "The plugin option 'Ticket board project' names it — check its spelling in " + CONFIGURE + "."],
    ask: outside("Can you see the project now?", ["done", "help", "stop"]), retry: "factory browser_read projects again, then choose the board project",
  },
  "browser-not-running": {
    who: "user", where: "outside", vars: [],
    say: "The browser with the Claude extension is not open. Open Microsoft Edge or Google Chrome (the one where you installed Claude), then click Done.",
    help: ["Use the browser where the Claude icon is in the toolbar.", "The extension must be signed in with the same Claude account as Claude Code (click the Claude icon to check)."],
    ask: outside("Is the browser open now?"), retry: "tabs_context_mcp, then open the Azure DevOps tab again", escalate: { after: 2, to: "browser-reconnect" },
  },
  "browser-site-permission": {
    who: "user", where: "outside", vars: [],
    say: "The Claude extension needs your OK to read dev.azure.com. Allow it in the browser (in the prompt, or click the Claude icon → allow this site), then click Done.",
    help: ["Click the Claude icon in the browser toolbar; its site settings list dev.azure.com.", "Your company may block the extension on some sites — then ask your admin (/ipayout:admin)."],
    ask: outside("Allowed dev.azure.com?"), retry: RETRY_READ, escalate: { after: 2, to: "browser-still-failing" },
  },
  "browser-dialog": {
    who: "user", where: "outside", vars: [],
    say: "A pop-up in the browser tab is waiting for you. Close it in the browser, then click Done.",
    help: ["Look at the Azure DevOps tab in Claude's tab group; a pop-up there blocks the extension."],
    ask: outside("Closed the pop-up?"), retry: RETRY_READ,
  },
  "browser-still-failing": {
    who: "user", where: "outside", vars: [],
    say: "Reading Azure DevOps in your browser keeps failing. Try once more, or use the Microsoft sign-in instead for now.",
    help: ["Close the Azure DevOps tab Claude opened; Claude opens a new one.", "Check the Claude extension is signed in (click its icon).", "Then type /chrome and choose Reconnect."],
    ask: outside("How should Claude continue?", ["done", "use-ado", "stop"]), retry: "open a new Azure DevOps tab (tabs_create_mcp + navigate), then the same read",
  },
  // ---------------------------------------------------------------- the browser (user acts in Claude Code)
  "browser-not-connected": {
    who: "user", where: "inside", vars: [],
    say: "The Claude browser extension is not connected to Claude Code, and ipayout reads Azure DevOps through it. Type /chrome, choose your browser and turn on Enabled by default, then type done (not installed yet? type install).",
    help: [], retry: "check for mcp__claude-in-chrome__* tools again and continue the same step; the user typed install → the browser step of /ipayout:setup (factory status browser.detected, then factory open_page extension)",
  },
  "browser-extension-missing": {
    who: "user", where: "outside", vars: ["browser"],
    say: "The Claude extension is not in {browser} yet. Claude opened its page there: click Add to Chrome (in Edge: Allow extensions from other stores, then Get). Open the extension, sign in and accept every pop-up until it shows the chat, then click Done.",
    help: ["Edge: on the Chrome Web Store page click Allow extensions from other stores → Allow → Get → Add extension.", "Chrome: Add to Chrome → Add extension.", "Pin it: puzzle icon in the toolbar → pin Claude. Click it and sign in with the same Claude account as here.", "Accept the terms and every pop-up the extension shows until it opens its chat box; before that Claude cannot use it.", "The page did not open? Open {browser} and go to https://chromewebstore.google.com, search for Claude (by Anthropic)."],
    ask: outside("Extension added and signed in?"), retry: "check for mcp__claude-in-chrome__* tools (ToolSearch); none → factory guidance browser-not-connected",
    escalate: { after: 2, to: "browser-still-failing" },
  },
  "browser-none": {
    who: "user", where: "outside", vars: [],
    say: "Claude found no Chrome or Edge for your user on this computer. Install Microsoft Edge or Google Chrome (or open it once if it is installed), then click Done.",
    help: ["Microsoft Edge: https://www.microsoft.com/edge", "Google Chrome: https://www.google.com/chrome", "A company computer? Your IT team can install it for you."],
    ask: outside("Is Edge or Chrome installed now?"), retry: "factory status → browser.detected again, then the extension step of /ipayout:setup",
  },
  "browser-reconnect": {
    who: "user", where: "inside", vars: [],
    say: "The connection to the Claude extension dropped. Type /chrome and choose Reconnect, then type done.",
    help: [], retry: "tabs_context_mcp, then continue the same step",
  },
  // ---------------------------------------------------------------- facts (nothing to do now)
  "browser-policy": {
    who: "user", where: "info", vars: [],
    say: "Your company has turned off the Claude browser extension, so Claude reads Azure DevOps with the Microsoft sign-in instead. Your admin can turn it on (they can run /ipayout:admin).",
    retry: "continue with the Microsoft sign-in path for this step",
  },
  "browser-unavailable-wsl": {
    who: "user", where: "info", vars: [],
    say: "The Claude browser extension does not work in WSL, so Claude reads Azure DevOps with the Microsoft sign-in here. For the browser, use Claude Code for Windows.",
    retry: "continue with the Microsoft sign-in path",
  },
  "browser-unavailable-apikey": {
    who: "user", where: "info", vars: [],
    say: "This Claude Code seems to use an API key, and the Claude browser extension needs a Claude Pro, Max, Team or Enterprise login. Claude uses the Microsoft sign-in for now; type /login to switch.",
    retry: "continue with the Microsoft sign-in path",
  },
  "browser-unavailable-provider": {
    who: "user", where: "info", vars: [],
    say: "This Claude Code runs through Bedrock, Google Cloud or Microsoft Foundry, where the Claude browser extension is not available. Claude reads Azure DevOps with the Microsoft sign-in instead.",
    retry: "continue with the Microsoft sign-in path",
  },
  "browser-unavailable-remote": {
    who: "user", where: "info", vars: [],
    say: "This Claude Code runs remotely, away from your browser. Claude reads Azure DevOps with the Microsoft sign-in instead.",
    retry: "continue with the Microsoft sign-in path",
  },
  // ---------------------------------------------------------------- Claude fixes it itself
  "browser-tab-gone": { who: "claude", vars: ["url"], say: "The Azure DevOps tab is gone. Call tabs_context_mcp, create a new tab (tabs_create_mcp), navigate it to {url} and run the same script there." },
  "browser-tab-wrong-site": { who: "claude", vars: ["url"], say: "The script ran outside Azure DevOps. Navigate the tab to {url} and run the same script again, unchanged." },
  "browser-no-answer": { who: "claude", vars: ["url"], say: "The browser returned nothing readable. Run the script once more, exactly as factory browser_read returned it, with mcp__claude-in-chrome__javascript_tool in a tab on {url}.", escalate: { after: 2, to: "browser-still-failing" } },
  "browser-busy": { who: "claude", vars: [], say: "Azure DevOps is busy (rate limit or server error). Wait a few seconds and run the same script once more.", escalate: { after: 2, to: "browser-still-failing" } },
  "no-session": { who: "claude", vars: ["command"], say: "No board project is chosen in this session. Run the /ipayout:start procedure now (it returns here), then continue with {command} where the user left off — do not show the ticket picker." },
  "board-not-chosen": { who: "claude", vars: [], say: "The board was not chosen. Read it again with factory browser_read board and board = the team board of the ticket types (e.g. Issues, Stories, Backlog items)." },
  // ---------------------------------------------------------------- the board project
  "board-no-ticket-types": {
    who: "user", where: "info", vars: ["project", "types"],
    say: "The project \"{project}\" has none of the ticket types Claude works with ({types}). It may hold only code; Claude asks you for the project with the tickets.",
    retry: "ask the board project again (/ipayout:start step 3)",
  },
  "org-not-found": {
    who: "user", where: "answer", vars: ["org"],
    say: "Azure DevOps has no organization \"{org}\" for this account. Pick or type the right one (the name after dev.azure.com/); Claude saves it for you.",
    ask: { question: "Which Azure DevOps organization does your company use?", options: [] }, retry: ORG_SET,
  },
  // ---------------------------------------------------------------- settings
  "org-missing": {
    who: "user", where: "answer", vars: [],
    say: "ipayout needs your company's Azure DevOps organization: the name after dev.azure.com/ in the address bar when Azure DevOps is open. Pick or type it; Claude saves it for you.",
    ask: { question: "Which Azure DevOps organization does your company use?", options: [] }, retry: ORG_SET,
  },
  "org-invalid": {
    who: "user", where: "answer", vars: ["value"],
    say: "The organization setting \"{value}\" is not an organization name. Pick or type the right one (the name after dev.azure.com/); Claude saves it for you.",
    ask: { question: "Which Azure DevOps organization does your company use?", options: [] }, retry: ORG_SET,
  },
  "org-saved": {
    who: "user", where: "inside", vars: ["org"],
    say: "Saved: ipayout uses the organization {org}. Type /reload-plugins so the Azure DevOps connection uses it too, then type done.",
    help: [], retry: ADO_CHECK,
  },
  "org-configure": {
    who: "user", where: "inside", vars: ["org"],
    say: "Claude could not change the plugin setting itself here. Open " + CONFIGURE + ", set Azure DevOps organization to {org}, then type /reload-plugins and done.",
    help: [], retry: ADO_CHECK,
  },
  "ado-reconnect": {
    who: "user", where: "inside", vars: [],
    say: "Connect the Azure DevOps server once: type /mcp, choose plugin:ipayout:ado, then Reconnect. Then type done.",
    help: [], retry: ADO_CHECK, escalate: { after: 1, to: "restart-claude" },
  },
  "org-corrected": {
    who: "user", where: "info", vars: ["value", "corrected"],
    say: "The organization setting is \"{value}\"; Claude uses \"{corrected}\". To keep it tidy, enter just {corrected} in " + CONFIGURE + ".",
    retry: "continue",
  },
  // ---------------------------------------------------------------- the Microsoft sign-in (ado MCP)
  "ado-signin-wait": {
    who: "user", where: "info", vars: [],
    say: "A Microsoft sign-in opens in your browser now (once per session, for the changes Claude makes) — sign in with your work account. Nothing within a minute? Check the taskbar or Dock; still nothing → press Esc and run the command again.",
    retry: "make the ado call",
  },
  "ado-signin-stuck": {
    who: "user", where: "inside", vars: [],
    say: "The Microsoft sign-in seems stuck. Press Esc, type /mcp → plugin:ipayout:ado → Reconnect, then run the command again.",
    help: [], retry: "run the same step again",
  },
  "ado-account-mismatch": {
    who: "user", where: "inside", vars: ["browserAccount", "adoAccount"],
    say: "You read Azure DevOps in the browser as {browserAccount}, but the Microsoft sign-in for changes is {adoAccount}. Type /mcp → plugin:ipayout:ado → Reconnect and sign in as {browserAccount}, then type done.",
    help: [], retry: "factory status, then the same step",
  },
  "ado-org-unknown": { who: "user", where: "answer", vars: [], say: "Azure DevOps did not recognise the organization name. Pick or type the right one (exactly the part after dev.azure.com/); Claude saves it for you.", ask: { question: "Which Azure DevOps organization does your company use?", options: [] }, retry: ORG_SET },
  "ado-admin-consent": { who: "user", where: "outside", vars: [], say: "Your company must approve the Azure DevOps sign-in once. Ask your Microsoft Entra (Azure AD) admin to grant consent (/ipayout:admin shows the steps), then click Done.", help: [], ask: outside("Has your admin approved it?", ["done", "stop"]), retry: "the same ado call" },
  "ado-personal-account": { who: "user", where: "outside", vars: [], say: "The Microsoft sign-in used a personal account. Sign in again with your work account (name@company), then click Done.", help: ["Guest in another company's directory? Set the plugin option 'Microsoft Entra tenant' (ask your admin)."], ask: outside("Signed in with your work account?", ["done", "help", "stop"]), retry: "the same ado call" },
  "ado-mfa": { who: "user", where: "outside", vars: [], say: "Finish the multi-factor step of the Microsoft sign-in in your browser, then click Done.", help: [], ask: outside("Finished the sign-in?", ["done", "stop"]), retry: "the same ado call" },
  "ado-conditional-access": { who: "user", where: "outside", vars: [], say: "Your company only allows this sign-in from a compliant device or network. Connect to the company VPN or a managed computer (or ask IT), then click Done.", help: [], ask: outside("Ready to try again?", ["done", "stop"]), retry: "the same ado call" },
  "ado-no-access": { who: "user", where: "outside", vars: [], say: "Azure DevOps did not accept your account for this organization. Ask your Azure DevOps admin to add your work account, then click Done.", help: ["Check the organization name too: " + CONFIGURE + "."], ask: outside("Were you added?", ["done", "help", "stop"]), retry: "the same ado call" },
  "ado-signin-cancelled": { who: "user", where: "outside", vars: [], say: "The Microsoft sign-in was closed before it finished. Click Done and sign in with your work account in the window that opens.", help: [], ask: outside("Try the sign-in again?", ["done", "stop"]), retry: "the same ado call" },
  // ---------------------------------------------------------------- this computer
  "net-certificate": { who: "user", where: "inside", vars: [], say: "Your network inspects secure connections with a company certificate Node.js does not know. Ask IT for the company root certificate (.pem), set the user environment variable NODE_EXTRA_CA_CERTS to its path, and restart Claude.", help: [], retry: "/ipayout:setup" },
  "net-proxy": { who: "user", where: "inside", vars: [], say: "Claude could not download Microsoft's Azure DevOps MCP server (registry.npmjs.org). Check the internet or VPN; behind a company proxy run npm config set proxy http://PROXY:PORT and npm config set https-proxy http://PROXY:PORT.", help: [], retry: "/ipayout:setup" },
  "npm-cache-broken": { who: "claude", where: "claude", vars: [], say: "An earlier first download of Microsoft's Azure DevOps server was cut off and left a broken npm folder (Node.js is fine). Run factory setup_install: it moves that folder aside (renamed, not deleted) and downloads again. Then factory guidance ado-reconnect.", help: [], retry: "factory setup_install" },
  "ado-downloading": {
    who: "user", where: "info", vars: [],
    say: "Microsoft's Azure DevOps server is downloading in the background (first time only, about a minute). Claude waits for it, then connects it.",
    help: [], retry: "factory setup_install (it waits for the running download), then factory guidance ado-reconnect",
  },
  "npm-404": { who: "user", where: "inside", vars: [], say: "npm cannot find Microsoft's Azure DevOps MCP package. If your company uses its own npm registry, ask IT to allow @azure-devops/mcp.", help: [], retry: "/ipayout:setup" },
  "npm-perms": { who: "user", where: "inside", vars: [], say: "npm cannot write to its cache folder. Run npm cache verify; if that fails, ask IT to fix the permissions of the npm cache folder.", help: [], retry: "/ipayout:setup" },
  "node-missing": { who: "user", where: "inside", vars: [], say: `Node.js (with npm/npx) is not available to Claude. Install it: ${platformGuide().install.node}. ${RESTART}`, help: [], retry: "/ipayout:setup" },
  "restart-claude": { who: "user", where: "inside", vars: [], say: `Restart Claude completely. ${RESTART.replace(/^Then restart Claude[^:]*: /, "")}`, help: [], retry: "the same command" },
  "version-mismatch": { who: "user", where: "inside", vars: [], say: "ipayout was updated while Claude was running. Quit Claude completely and open it again before continuing.", help: [], retry: "the same command" },
  "plugin-damaged": { who: "user", where: "inside", vars: [], say: "A part of the ipayout plugin is missing or blocked (often antivirus). Update or reinstall it (/plugin → ipayout), then restart Claude.", help: [], retry: "the same command" },
};

// Error text (npm, Microsoft sign-in, Azure DevOps) → code. First match wins; order matters.
export const ERROR_PATTERNS = [
  [/Failed to fetch tenant|x-vss-resourcetenant/i, "ado-org-unknown"],
  [/AADSTS65001|AADSTS90094|admin (approval|consent)|need admin/i, "ado-admin-consent"],
  [/AADSTS50020|does not exist in tenant|personal Microsoft account|MSA account/i, "ado-personal-account"],
  [/AADSTS5007[69]|multi-?factor|\bMFA\b/i, "ado-mfa"],
  [/AADSTS5300[0-3]|AADSTS50105|conditional access|compliant device/i, "ado-conditional-access"],
  [/AADSTS50058|user_?cancel|access_denied|authentication was cancel/i, "ado-signin-cancelled"],
  [/TF400813|\b401\b|Unauthorized|not authorized to access/i, "ado-no-access"],
  [/SELF_SIGNED_CERT_IN_CHAIN|UNABLE_TO_GET_ISSUER_CERT|UNABLE_TO_VERIFY_LEAF_SIGNATURE|CERT_HAS_EXPIRED|certificate/i, "net-certificate"],
  [/ENOTFOUND|EAI_AGAIN|ETIMEDOUT|ECONNRESET|ECONNREFUSED|EPROTO|network|proxy/i, "net-proxy"],
  [/E404|ETARGET|No matching version|404 Not Found/i, "npm-404"],
  [/EACCES|EPERM|operation not permitted|permission denied/i, "npm-perms"],
  // a cut-off first download (ENOENT on npx's own folder) is not a missing Node.js
  [/_npx[\\/][0-9a-f]{16}[\\/]package\.json/i, "npm-cache-broken"],
  [/ENOENT|not recognized as an internal or external command|command not found|cannot find npx/i, "node-missing"],
];

/** The code for an error message (npm, Microsoft sign-in, Azure DevOps), or null. */
export function classifyError(text) {
  const t = String(text || "");
  return ERROR_PATTERNS.find(([re]) => re.test(t))?.[1] || null;
}

// A value from Azure DevOps or the settings, safe inside a sentence: no markup, no line breaks, short.
const clean = (v) => String(v ?? "").replace(/[^\w.@+:/ \-<>']/g, "").replace(/\s+/g, " ").trim().slice(0, 100);
const fill = (text, vars) => String(text).replace(/\{(\w+)\}/g, (_, k) => clean(vars[k] ?? DEFAULTS[k] ?? ""));

/**
 * The guidance for a code: { code, who, where, text (for the user), help[], ask {question, options[{label,
 * description}]} | null, claude (the fixed instruction for Claude) }. `attempt` = how often this code came already;
 * at `escalate.after` the escalation code is returned instead.
 */
export function guide(code, vars = {}, { attempt = 0 } = {}) {
  const e = CATALOGUE[code];
  if (!e) throw new Error(`unknown guidance code ${code}`);
  if (e.escalate && attempt >= e.escalate.after && e.escalate.to !== code) return guide(e.escalate.to, vars, { attempt: 0 });
  const text = fill(e.say, vars);
  const help = (e.help || []).map((h) => fill(h, vars));
  const ask = e.ask ? { question: fill(e.ask.question, vars), options: e.ask.options.map((o) => ({ ...OPTIONS[o] })) } : null;
  const retry = fill(e.retry || "", vars);
  let claude;
  if (e.who === "claude") claude = `ipayout guidance ${code} — do this yourself now, without asking the user: ${text}`;
  else {
    const head = `ipayout guidance ${code} — the user already sees this message: «${text}». Do not rephrase it or add steps.`;
    if (e.where === "outside") {
      claude = `${head} Ask with AskUserQuestion exactly: "${ask.question}" — options ${ask.options.map((o) => `"${o.label}" (${o.description})`).join(", ")}. `
        + `"Done" → ${retry}. `
        + (help.length ? `"Help me" → show these steps numbered: ${help.map((h, i) => `${i + 1}. ${h}`).join(" ")} — then ask again. ` : "")
        + (e.ask.options.includes("use-ado") ? `"Use Microsoft sign-in instead" → do this step through the ado MCP (the Microsoft sign-in path; say "ado-signin-wait" first). ` : "")
        + (e.ask.options.includes("stop") ? `"Stop for now" → stop and say how to continue later. ` : "");
    } else if (e.where === "answer") {
      claude = `${head} Ask for it now: factory status → organizationCandidates (found on this computer). Found → AskUserQuestion "${ask.question}" with one option per candidate (label: the name; description: where it was found; only one found → add "Another organization" — "I'll type it"); the user can type another under Other. None found → ask in one short line and end your turn; the user types or pastes it. Never pick one yourself. Then: ${retry}.`;
    } else if (e.where === "inside") {
      claude = `${head} End your turn now — the user acts in Claude Code, and a question dialog would block that. When the user says done: ${retry}.`;
    } else {
      claude = `${head} Nothing for the user to do now; continue: ${retry}.`;
    }
  }
  return { code, who: e.who, where: e.who === "claude" ? "claude" : e.where, text, help, ask, claude: claude.trim() };
}

/** Plain-language fix for an error message, or null (the old prereqs explain()). */
export function explain(text) {
  const code = classifyError(text);
  return code ? guide(code).text : null;
}

/**
 * Where the Claude browser extension cannot work, from the environment Claude Code gives hooks and MCP servers:
 * {supported: false, code, reason} or {supported: "unknown"} — only Claude's tool list proves it is connected.
 * Missing variables prove nothing (Claude Code can scrub them), so this never says "yes".
 */
export function browserEnvironment(env = process.env, { platform = process.platform, readText = null } = {}) {
  const on = (v) => /^(1|true|yes|on)$/i.test(String(v ?? "").trim());
  if (platform === "linux") {
    let kernel = "";
    if (readText) { for (const f of ["/proc/sys/kernel/osrelease", "/proc/version"]) { try { kernel += readText(f); } catch { /* not there */ } } }
    if (env.WSL_DISTRO_NAME || env.WSL_INTEROP || /microsoft|wsl/i.test(kernel)) return { supported: false, code: "browser-unavailable-wsl", reason: "WSL" };
  }
  if (on(env.CLAUDE_CODE_REMOTE)) return { supported: false, code: "browser-unavailable-remote", reason: "remote session" };
  if (["CLAUDE_CODE_USE_BEDROCK", "CLAUDE_CODE_USE_VERTEX", "CLAUDE_CODE_USE_FOUNDRY"].some((k) => on(env[k]))) return { supported: false, code: "browser-unavailable-provider", reason: "Bedrock / Google Cloud / Microsoft Foundry" };
  if (env.ANTHROPIC_API_KEY || env.ANTHROPIC_AUTH_TOKEN) return { supported: false, code: "browser-unavailable-apikey", reason: "API key login (probably)" };
  return { supported: "unknown" };
}

// ---------------------------------------------------------------------------- the Claude browser extension's errors
// The extension's exact error texts are not documented; families of synonyms, first match wins. Unknown text →
// a per-tool fallback (and a log line for the plugin owner).
const BROWSER_ERRORS = [
  [/disabled by (your )?(organi[sz]ation|admin)|organi[sz]ation'?s? policy|blocked by (your )?(admin|policy)/i, "browser-policy"],
  [/no browsers? (are |is )?(connected|available|running|open)|browser (is )?not (running|open)|(chrome|edge) is not (running|open)/i, "browser-not-running"],
  [/receiving end does not exist|extension context invalidated|service worker|reconnect/i, "browser-reconnect"],
  [/extension (is )?not (connected|detected|installed|available)|native messaging|native host|bridge|websocket|socket (hang up|closed)|eaddrinuse|econnrefused|not connected/i, "browser-not-connected"],
  [/no tab (with id|available|found)|tab\b.{0,30}\b(closed|not found|does not exist|doesn'?t exist|invalid|no longer)|invalid tab/i, "browser-tab-gone"],
  [/cannot access (a )?(chrome|edge|about|chrome-extension):/i, "browser-tab-wrong-site"],
  [/permission|not allowed|denied|cannot access (contents of )?(the )?(url|page)|site access/i, "browser-site-permission"],
  [/\b(dialog|alert|confirm|beforeunload|prompt is open)\b/i, "browser-dialog"],
  [/timed? ?out|timeout|took too long/i, "browser-no-answer"],
];
const FALLBACK = { tabs_context_mcp: "browser-not-connected", tabs_create_mcp: "browser-not-connected", navigate: "browser-tab-gone", javascript_tool: "browser-no-answer" };

/** The code for an error of a browser tool, or null when it is not an error we can help with. */
export function classifyBrowserError(text, toolName = "") {
  const t = String(text || "").replace(/\s+/g, " ").slice(0, 2000);
  const hit = BROWSER_ERRORS.find(([re]) => re.test(t))?.[1];
  if (hit) return { code: hit, known: true };
  const name = String(toolName).split("__").pop();
  return { code: FALLBACK[name] || "browser-no-answer", known: false };
}

const PERSONAL = /@(outlook|hotmail|live|msn|passport|gmail|yahoo|icloud|me|proton(mail)?)\.[a-z.]+$/i;
export const isPersonalAccount = (email) => PERSONAL.test(String(email || "").trim());
const LOGIN_HOST = /^https?:\/\/(login\.microsoftonline\.com|login\.live\.com|login\.windows\.net|login\.microsoft\.com|aex\.dev\.azure\.com|app\.vssps\.visualstudio\.com|spsprod[\w-]*\.vssps\.visualstudio\.com|account\.live\.com|signup\.live\.com)(?=[/:?#]|$)/i;
export const isLoginUrl = (url) => LOGIN_HOST.test(String(url || "").trim());

/**
 * A failed plugin read (lib/browser.mjs answer, ok: false) → {code, vars}. `known` = what the plugin knows
 * (org, the account seen by an earlier `me` read, the board project).
 */
export function classifyAnswer(a, known = {}) {
  const org = known.org || a?.org || "";
  const url = `https://dev.azure.com/${org}`;
  const msg = String(a?.message || "");
  const fromMsg = msg.match(/user '([^']+)'/i)?.[1] || String(a?.userData || "").split(":").pop() || "";
  const account = (fromMsg.includes("@") ? fromMsg : "") || known.account || "";
  const project = a?.params?.project || known.project || "";
  switch (a?.error) {
    case "not-azure-devops":
      return isLoginUrl(a?.at) ? { code: "browser-signin-needed", vars: { url } } : { code: "browser-tab-wrong-site", vars: { url } };
    case "signed-out":
      if (account && isPersonalAccount(account)) return { code: "browser-personal-account", vars: { account } };
      if (account || /TF400813|not authorized/i.test(msg)) return { code: "browser-wrong-account", vars: { account: account || "an account", org } };
      return { code: "browser-signin-needed", vars: { url } };
    case "no-access":
      if (account && isPersonalAccount(account)) return { code: "browser-personal-account", vars: { account } };
      return project ? { code: "project-not-visible", vars: { project, account: account || "your account" } } : { code: "browser-wrong-account", vars: { account: account || "your account", org } };
    case "not-found":
      return project ? { code: "project-not-visible", vars: { project, account: account || "your account" } } : { code: "org-not-found", vars: { org } };
    case "no-eligible-types":
      return { code: "board-no-ticket-types", vars: { project } };
    case "http":
      return Number(a?.status) === 429 || Number(a?.status) >= 500 ? { code: "browser-busy", vars: {} } : { code: "browser-no-answer", vars: { url } };
    default:
      return { code: "browser-no-answer", vars: { url } };
  }
}
