// Cross-platform path rules. Windows paths use "\" and ignore letter case, so a check written as
// `target.startsWith(root + "/")` is always false there (5.6.3 refused every imported file on Windows and could not
// insert the reviewed file at delivery). Every "is this inside the workspace?" decision goes through this file.
// `win` is a parameter so the tests can check the Windows rules on any computer.
import { existsSync, realpathSync } from "node:fs";
import path from "node:path";

export const IS_WIN = process.platform === "win32";
const flavor = (win) => (win ? path.win32 : path.posix);

// Windows long-path prefix: \\?\C:\x is C:\x, \\?\UNC\server\share is \\server\share.
const unprefix = (s, win) => (win ? String(s).replace(/^[\\/]{2}[?.][\\/]UNC[\\/]/i, "\\\\").replace(/^[\\/]{2}[?.][\\/]/, "") : String(s));

/** `target` relative to `root` with "/" separators: "" for the root itself, null when outside (or another drive). */
export function relInside(root, target, { win = IS_WIN } = {}) {
  const p = flavor(win);
  const rel = p.relative(p.resolve(unprefix(root, win)), p.resolve(unprefix(target, win))); // win32.relative ignores letter case
  if (rel === "") return "";
  if (p.isAbsolute(rel) || rel === ".." || rel.startsWith(`..${p.sep}`)) return null;
  return win ? rel.replaceAll("\\", "/") : rel;
}

export const isInside = (root, target, opts) => relInside(root, target, opts) !== null;

/**
 * The real path the file system uses: symlinks resolved and, on Windows, short 8.3 names expanded
 * (C:\\Users\\DAVIDG~1 → C:\\Users\\David Gadyan). For a file that does not exist yet, its nearest existing folder is
 * resolved and the rest appended. Compare two canonical paths with isInside.
 */
export function canonical(p) {
  let head = path.resolve(unprefix(p, IS_WIN));
  const rest = [];
  while (!existsSync(head)) {
    const up = path.dirname(head);
    if (up === head) return path.resolve(p);
    rest.unshift(path.basename(head));
    head = up;
  }
  try { return path.join(realpathSync.native(head), ...rest); } catch { return path.resolve(p); }
}

// Names that are .git to the file system although they do not look like it: any letter case (Windows, macOS),
// trailing dots/spaces and 8.3 short names (Windows), invisible Unicode characters (macOS).
const INVISIBLE = /[\u200b-\u200f\u202a-\u202e\u2060-\u2064\ufeff]/g;
function isGitName(segment, win) {
  const s = segment.replace(INVISIBLE, "").toLowerCase();
  if (s === ".git") return true;
  return win && (s.replace(/[. ]+$/, "") === ".git" || /^git~\d+$/.test(s));
}

// Names Windows silently changes: a trailing dot or space is dropped (a.cs. writes a.cs), device names (CON, NUL,
// COM1, …, with any extension) are not files at all.
const WIN_DEVICE = /^(con|prn|aux|nul|com[0-9\u00b9\u00b2\u00b3]|lpt[0-9\u00b9\u00b2\u00b3]|conin\$|conout\$)(\..*)?$/i;
const winRewrites = (segment) => /[. ]$/.test(segment) || WIN_DEVICE.test(segment);

/**
 * Azure Repos path ("/src/App.cs") → absolute file inside `worktree`. Throws when the path would leave the
 * workspace, reach git's own files, or (Windows) use a drive letter or an alternate data stream.
 */
export function repoFileTarget(worktree, repoPath, { win = IS_WIN } = {}) {
  const raw = String(repoPath ?? "");
  if (!raw || raw.includes("\0") || raw.includes("\\")) throw new Error(`refusing path outside the workspace: ${raw}`);
  const p = flavor(win);
  const target = p.resolve(worktree, `.${raw.startsWith("/") ? "" : "/"}${raw}`);
  const rel = relInside(worktree, target, { win });
  if (!rel) throw new Error(`refusing path outside the workspace: ${raw}`);
  if (rel.split("/").some((s) => isGitName(s, win))) throw new Error(`refusing a path inside .git: ${raw}`);
  if (win && rel.includes(":")) throw new Error(`refusing a path with ":" (drive or data stream): ${raw}`);
  if (win && rel.split("/").some(winRewrites)) throw new Error(`refusing a name Windows cannot store as written: ${raw}`);
  return target;
}

/** Does a shell command mention `dir`? On Windows in any letter case and slash style, including Git Bash's /c/… form. */
export function mentionsPath(cmd, dir, { win = IS_WIN } = {}) {
  if (!dir) return false;
  if (!win) return String(cmd).includes(dir);
  const norm = (s) => String(s).replaceAll("\\", "/").toLowerCase();
  const c = norm(cmd);
  const d = norm(dir).replace(/\/+$/, "");
  return c.includes(d) || c.includes(d.replace(/^([a-z]):/, "/$1"));
}

/** Repo-relative path ("src/a.cs" or "src\\a.cs") inside one of the allowed folders (repo setting `paths`)? */
export function inAllowedFolders(rel, folders, { win = IS_WIN } = {}) {
  const norm = (s) => {
    const v = String(s).replaceAll("\\", "/").replace(/^\/+/, "");
    return win ? v.toLowerCase() : v;
  };
  const file = norm(rel);
  return folders.map((f) => norm(f).replace(/\/?$/, "/")).some((f) => file.startsWith(f));
}
