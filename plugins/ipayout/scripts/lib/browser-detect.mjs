// Which Chromium browsers this user has, and whether the Claude extension is installed in one of their profiles — so
// /ipayout:setup can say exactly what is missing ("Edge is there, the Claude extension is not") and open the install
// page in the right browser. File checks only (a browser's profile folder, the extension's folder in it). Only Claude's
// tool list proves the extension is CONNECTED (/chrome); this cannot. No dependencies.
import { spawn } from "node:child_process";
import { existsSync, readdirSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";

export const EXTENSION_ID = "fcoeoabgfenejglbffodgkkbkcdhcgfn"; // "Claude" in the Chrome Web Store

// per browser: its user-data folder on each system (relative to LOCALAPPDATA / APPDATA on Windows, Application Support
// on macOS, ~/.config on Linux), how to open a page in it, and whether the user-data folder is itself the profile
export const BROWSERS = [
  { id: "edge", name: "Microsoft Edge", win: ["local", "Microsoft/Edge/User Data"], mac: "Microsoft Edge", linux: "microsoft-edge", open: { win: "msedge", mac: "Microsoft Edge", linux: "microsoft-edge" } },
  { id: "chrome", name: "Google Chrome", win: ["local", "Google/Chrome/User Data"], mac: "Google/Chrome", linux: "google-chrome", open: { win: "chrome", mac: "Google Chrome", linux: "google-chrome" } },
  { id: "brave", name: "Brave", win: ["local", "BraveSoftware/Brave-Browser/User Data"], mac: "BraveSoftware/Brave-Browser", linux: "BraveSoftware/Brave-Browser", open: { win: "brave", mac: "Brave Browser", linux: "brave-browser" } },
  { id: "arc", name: "Arc", mac: "Arc/User Data", open: { mac: "Arc" } },
  { id: "vivaldi", name: "Vivaldi", win: ["local", "Vivaldi/User Data"], mac: "Vivaldi", linux: "vivaldi", open: { win: "vivaldi", mac: "Vivaldi", linux: "vivaldi" } },
  { id: "opera", name: "Opera", win: ["roaming", "Opera Software/Opera Stable"], mac: "com.operasoftware.Opera", linux: "opera", single: true, open: { win: "opera", mac: "Opera", linux: "opera" } },
  { id: "chromium", name: "Chromium", win: ["local", "Chromium/User Data"], mac: "Chromium", linux: "chromium", open: { mac: "Chromium", linux: "chromium" } },
];

/** The user-data folder of a browser on this system, or null. */
export function userDataDir(b, { platform = process.platform, env = process.env, home = homedir() } = {}) {
  if (platform === "win32") {
    if (!b.win) return null;
    const base = b.win[0] === "local" ? env.LOCALAPPDATA || join(home, "AppData", "Local") : env.APPDATA || join(home, "AppData", "Roaming");
    return join(base, ...b.win[1].split("/"));
  }
  if (platform === "darwin") return b.mac ? join(home, "Library", "Application Support", ...b.mac.split("/")) : null;
  return b.linux ? join(env.XDG_CONFIG_HOME || join(home, ".config"), ...b.linux.split("/")) : null;
}

/**
 * [{id, name, extension: true|false}] — the browsers this user has run (their profile folder exists), and whether the
 * Claude extension is in any of their profiles (Default, Profile 1, …). Never throws.
 */
export function detectBrowsers({ platform = process.platform, env = process.env, home = homedir(), exists = existsSync, list = (d) => readdirSync(d) } = {}) {
  const out = [];
  for (const b of BROWSERS) {
    const dir = userDataDir(b, { platform, env, home });
    try {
      if (!dir || !exists(dir)) continue;
      // a browser counts once it has a profile (a leftover folder without one does not)
      let profiles = b.single ? (exists(join(dir, "Preferences")) ? [dir] : []) : [];
      if (!b.single) {
        try { profiles = list(dir).filter((n) => n === "Default" || /^Profile \d+$/.test(n)).map((n) => join(dir, n)); } catch { profiles = []; }
      }
      if (!profiles.length) continue;
      out.push({ id: b.id, name: b.name, extension: profiles.some((p) => exists(join(p, "Extensions", EXTENSION_ID))) });
    } catch { /* unreadable: not listed */ }
  }
  return out;
}

/**
 * How to open `url` in a browser (id from BROWSERS, or null = the default browser): {cmd, args}. The URL must be one
 * of the plugin's own pages (the caller checks); on Windows `start` resolves msedge/chrome/… from App Paths.
 */
export function openCommand(url, browserId = null, platform = process.platform) {
  if (!/^https:\/\/[\w.-]+(\/[\w./-]*)?$/.test(url)) throw new Error("not a page ipayout opens");
  const b = BROWSERS.find((x) => x.id === browserId);
  if (platform === "win32") return { cmd: "cmd.exe", args: ["/d", "/c", "start", "\"\"", ...(b?.open.win ? [b.open.win] : []), url] };
  if (platform === "darwin") return { cmd: "open", args: [...(b?.open.mac ? ["-a", b.open.mac] : []), url] };
  return b?.open.linux ? { cmd: b.open.linux, args: [url] } : { cmd: "xdg-open", args: [url] };
}

/** Open the page; resolves {ok, error?} without waiting for the browser to close. */
export function openPage(url, browserId = null, { platform = process.platform, run = spawn } = {}) {
  const { cmd, args } = openCommand(url, browserId, platform);
  return new Promise((done) => {
    let child;
    try {
      child = run(cmd, args, { detached: true, stdio: "ignore", windowsHide: true, windowsVerbatimArguments: platform === "win32" });
    } catch (e) { return done({ ok: false, error: e.message }); }
    let settled = false;
    const finish = (r) => { if (!settled) { settled = true; done(r); } };
    child.on("error", (e) => finish({ ok: false, error: e.message }));
    child.on("exit", (code) => finish(code === 0 || code === null ? { ok: true } : { ok: false, error: `exit code ${code}` }));
    setTimeout(() => finish({ ok: true }), 3000); // `open`/`start` return at once; a browser binary keeps running
    child.unref?.();
  });
}
