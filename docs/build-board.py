"""Build docs/ipayout-phase1-architecture.html from docs/ipayout-phase1.arch.js.

Usage (from the repo root):  python3 docs/build-board.py

1. Runs the architecture-design builder (layout checks must pass).
2. Hides the board header text, the legend and the credits footer (credits stay in the page source).
3. Adds a Play walkthrough: it highlights the connections of each step, from ① to ⑱, with a caption.
"""
import json
import pathlib
import re
import shutil
import subprocess
import sys

ROOT = pathlib.Path(__file__).resolve().parent
SRC = ROOT / "ipayout-phase1.arch.js"
OUT = ROOT / "ipayout-phase1-architecture.html"
BUILDER = pathlib.Path.home() / ".claude/skills/architecture-design/scripts/build.py"

# Each step: caption + the connections (from, to) and extra tiles it lights up.
STEPS = [
    ("① The ticket author writes the ticket in Azure Boards and tags the repository (repo:<name>).",
     [("author", "boards")], []),
    ("② The developer opens Claude Desktop and runs /ipayout:start, then /ipayout:ticket.",
     [("dev", "claude")], []),
    ("③ The Azure DevOps MCP opens Microsoft sign-in with the developer's own work account. The developer picks a "
     "project they can access; access control limits every later call to it.",
     [("claude", "hooks"), ("hooks", "ado"), ("ado", "entra")], []),
    ("④ Claude reads the ticket and its comments through the Azure DevOps MCP.",
     [("claude", "hooks"), ("hooks", "ado"), ("ado", "boards")], []),
    ("⑤ Anything unclear: Claude asks the developer in a dialog, or the ticket author on the ticket.",
     [("claude", "dev"), ("boards", "author")], []),
    ("⑥ The critic agent challenges the plan. ⑦ The developer approves it; the factory records the approval.",
     [("claude", "dev"), ("hooks", "factory")], ["claude"]),
    ("⑧ The ticket branch is created in Azure Repos; the ticket moves to in progress, assigned, tag claude-active.",
     [("hooks", "ado"), ("ado", "repos"), ("ado", "boards")], []),
    ("⑨ The repository files are read through the MCP into a temporary scratch copy (no git credentials).",
     [("ado", "repos"), ("hooks", "factory"), ("factory", "workspace")], []),
    ("⑩ Claude writes the code in the scratch copy; the factory runs the allowed build and test checks.",
     [("claude", "hooks"), ("hooks", "factory"), ("factory", "workspace")], []),
    ("⑪ The reviewer agent reviews the real diff and the check results (max 2 fix rounds). "
     "⑫ The critic challenges the finished change.",
     [("claude", "hooks"), ("hooks", "factory")], ["claude"]),
    ("⑬ The developer approves the delivery and picks the reviewers, offered from Azure DevOps.",
     [("claude", "dev")], []),
    ("⑭ Each file is committed through the MCP. The hook inserts the exact reviewed file; the factory verifies "
     "every commit.",
     [("hooks", "ado"), ("ado", "repos"), ("hooks", "factory")], []),
    ("⑮ A draft PR is opened and linked to the ticket; the reviewers are added and @mentioned.",
     [("ado", "repos"), ("repos", "prrev")], []),
    ("⑯ The ticket moves to In Review with the PR link; the run report and audit trail are saved.",
     [("ado", "boards"), ("factory", "audit")], []),
    ("⑰ A person reviews, publishes and merges the PR. Claude never merges.",
     [("prrev", "repos")], []),
    ("⑱ Review comments go back to the developer: /ipayout:pr-fix runs the same steps again.",
     [("prrev", "dev")], []),
]

CSS = """<style>
#legend, #credits, #boardTitle, #hint { display: none !important; }
.board-bar > div:first-child { flex: 1 1 320px; min-width: 0; }
#playCap { margin: 0; font-size: 14px; line-height: 1.45; color: var(--fg); min-height: 1.45em; }
#playCap b { font-variant-numeric: tabular-nums; color: var(--muted); font-weight: 600; margin-right: 6px; }
#playBtn { min-width: 132px; border: 0; color: #fff; font-weight: 700; letter-spacing: .2px;
  background: linear-gradient(135deg, #7c3aed 0%, #db2777 55%, #f59e0b 100%);
  box-shadow: 0 4px 14px rgba(219, 39, 119, .35); }
#playBtn:hover { filter: brightness(1.08); box-shadow: 0 6px 18px rgba(219, 39, 119, .45); }
#playBtn:focus-visible { outline: 2px solid #db2777; outline-offset: 2px; }
#playBtn.idle { animation: flowPulse 2.2s ease-in-out infinite; }
@keyframes flowPulse { 0%, 100% { box-shadow: 0 4px 14px rgba(219, 39, 119, .35); } 50% { box-shadow: 0 4px 22px rgba(124, 58, 237, .6); } }
@media (prefers-reduced-motion: reduce) { #playBtn.idle { animation: none; } }
</style>"""

JS = """<script>
(() => {
  const STEPS = __STEPS__;
  const stage = document.getElementById('stage');
  const bar = document.querySelector('.board-bar > div');
  const tools = document.querySelector('.tools');
  if (!stage || !bar || !tools) return;
  const cap = document.createElement('p'); cap.id = 'playCap'; cap.setAttribute('aria-live', 'polite'); bar.appendChild(cap);
  const mk = (txt, label) => { const b = document.createElement('button'); b.className = 'btn'; b.type = 'button'; b.textContent = txt; if (label) b.setAttribute('aria-label', label); return b; };
  // remove the header text, legend and credits from the page (not only hidden)
  ['boardTitle', 'hint', 'legend', 'credits'].forEach(id => document.getElementById(id)?.remove());
  const PLAY = '▶ Show Flow';
  const prev = mk('‹', 'Previous step'), play = mk(PLAY), next = mk('›', 'Next step');
  play.id = 'playBtn'; play.classList.add('idle');
  tools.prepend(prev, play, next);
  let i = -1, timer = null;
  const DELAY = 4500;
  function clear() {
    stage.querySelectorAll('[data-near],[data-current]').forEach(x => { x.removeAttribute('data-near'); x.removeAttribute('data-current'); });
    stage.querySelectorAll('.edge[data-on]').forEach(x => x.removeAttribute('data-on'));
  }
  function show() {
    if (i < 0) return;
    const [text, conns, tiles] = STEPS[i];
    clear(); stage.setAttribute('data-active', '');
    const node = id => stage.querySelector('.node[data-id="' + id + '"]');
    for (const [f, t] of conns) {
      const e = stage.querySelector('.edge[data-from="' + f + '"][data-to="' + t + '"]');
      if (e) e.setAttribute('data-on', '');
      [f, t].forEach(id => node(id)?.setAttribute('data-near', ''));
    }
    for (const id of tiles) { const n = node(id); n?.setAttribute('data-near', ''); n?.setAttribute('data-current', ''); }
    cap.innerHTML = '<b>' + (i + 1) + ' / ' + STEPS.length + '</b>';
    cap.appendChild(document.createTextNode(text));
  }
  function go(n) { i = Math.max(0, Math.min(STEPS.length - 1, n)); show(); }
  function stop() { clearInterval(timer); timer = null; play.textContent = PLAY; }
  function start() {
    if (i >= STEPS.length - 1 || i < 0) go(0); else show();
    play.textContent = '❚❚ Pause'; play.classList.remove('idle');
    timer = setInterval(() => { if (i >= STEPS.length - 1) { stop(); return; } go(i + 1); }, DELAY);
  }
  play.addEventListener('click', () => timer ? stop() : start());
  prev.addEventListener('click', () => { stop(); go(i < 0 ? 0 : i - 1); });
  next.addEventListener('click', () => { stop(); go(i + 1); });
  // the board's own hover clears highlights when the pointer leaves; put the current step back
  stage.addEventListener('pointerleave', () => { if (i >= 0) setTimeout(show, 0); });
})();
</script>"""


def main() -> int:
    tmp = ROOT / ".board-build.html"  # build here; the real page is replaced only when everything succeeded
    r = subprocess.run([sys.executable, str(BUILDER), str(SRC), "-o", str(tmp), "--check"], capture_output=True, text=True)
    shutil.rmtree(ROOT / ".board-build-shots", ignore_errors=True)
    (ROOT / ".board-build-check.json").unlink(missing_ok=True)
    sys.stdout.write(r.stdout[-600:])
    sys.stderr.write(r.stderr[-600:])
    if r.returncode != 0 or not re.search(r"(^|\s)0 error\(s\)", r.stdout):
        print("builder checks failed; page not changed", file=sys.stderr)
        tmp.unlink(missing_ok=True)
        return 1
    html = tmp.read_text(encoding="utf-8")
    tmp.unlink()
    steps = json.dumps(STEPS, ensure_ascii=False).replace("</", "<\\/")
    html = html.replace("</head>", CSS + "</head>", 1).replace("</body>", JS.replace("__STEPS__", steps) + "</body>", 1)
    OUT.write_text(html, encoding="utf-8")
    print(f"built {OUT.name}: {len(STEPS)} play steps")
    return 0


if __name__ == "__main__":
    sys.exit(main())
