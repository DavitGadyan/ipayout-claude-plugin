#!/usr/bin/env bash
# ipayout - first-time setup for macOS and Linux.
# The Claude app needs Git before it can add the plugin's marketplace, and the plugin needs Node.js 20 or later.
# The plugin cannot install them itself (it is not on the computer yet), so this script does: it installs what is
# missing, downloads Microsoft's Azure DevOps MCP server once, adds (or updates) the plugin when the `claude` command
# is available, and opens the Claude browser extension in Chrome or Edge. Safe to run again.
#
# Run in Terminal:
#   curl -fsSL https://raw.githubusercontent.com/DavitGadyan/ipayout-claude-plugin/main/install.sh | bash
#
# macOS: Git from Homebrew or Apple's Command Line Tools; Node.js from Homebrew or the official installer (checksum
# checked; macOS asks for your password). Linux: Git from apt or dnf (asks for your password); Node.js from the
# official archive into ~/.local (no password; checksum checked).
set -u

MARKETPLACE="DavitGadyan/ipayout-claude-plugin"
MARKETPLACE_NAME="ipayout-tools"
PLUGIN_ID="ipayout@ipayout-tools"
MIN_NODE=20
NODE_DIST="https://nodejs.org/dist"
ADO_PACKAGE="@azure-devops/mcp@2.11.1"
EXT_ID="fcoeoabgfenejglbffodgkkbkcdhcgfn"
STORE_URL="https://chromewebstore.google.com/detail/claude/$EXT_ID"

say() { printf 'ipayout: %s\n' "$*"; }
ok() { printf '  OK  %s\n' "$*"; }
warn() { printf '  !   %s\n' "$*" >&2; }
has() { command -v "$1" >/dev/null 2>&1; }
git_works() { git --version >/dev/null 2>&1; }
node_major() {
  local v
  v="$(node --version 2>/dev/null || true)"
  v="${v#v}"; v="${v%%.*}"
  case "$v" in ''|*[!0-9]*) echo 0 ;; *) echo "$v" ;; esac
}

# The newest Node.js LTS version, e.g. v24.12.0 (the index lists one release per line, newest first).
latest_lts() {
  local index
  index="$(curl -fsSL "$NODE_DIST/index.json")" || return 1
  printf '%s\n' "$index" | grep -m1 '"lts":"' | sed -E 's/.*"version":"(v[0-9]+\.[0-9]+\.[0-9]+)".*/\1/'
}

# Download a Node.js file and check it against the release's SHA-256 list. Prints the local path.
node_download() {
  local ver="$1" file="$2" dir expected actual
  dir="$(mktemp -d)" || return 1
  curl -fsSL -o "$dir/$file" "$NODE_DIST/$ver/$file" || return 1
  expected="$(curl -fsSL "$NODE_DIST/$ver/SHASUMS256.txt" | awk -v f="$file" '$2 == f { print $1 }')"
  if has sha256sum; then actual="$(sha256sum "$dir/$file" | awk '{ print $1 }')"; else actual="$(shasum -a 256 "$dir/$file" | awk '{ print $1 }')"; fi
  if [ -z "$expected" ] || [ "$expected" != "$actual" ]; then warn "the download of $file does not match its checksum - not installed"; return 1; fi
  printf '%s\n' "$dir/$file"
}

install_git_mac() {
  if has brew; then say "Installing Git with Homebrew."; brew install git; return; fi
  say "Installing Apple's Command Line Tools (they include Git). Click Install in the window that opens; it takes a few minutes."
  xcode-select --install >/dev/null 2>&1 || true
  local waited=0
  until xcode-select -p >/dev/null 2>&1 && git_works; do
    sleep 10; waited=$((waited + 10))
    if [ "$waited" -ge 1800 ]; then warn "still not installed after 30 minutes - finish the Command Line Tools install, then run this again"; return 1; fi
  done
}

install_node_mac() {
  if has brew; then say "Installing Node.js with Homebrew."; brew install node; return; fi
  local ver pkg
  ver="$(latest_lts)" || { warn "cannot reach nodejs.org"; return 1; }
  say "Downloading Node.js $ver (official installer)."
  pkg="$(node_download "$ver" "node-$ver.pkg")" || return 1
  say "Installing Node.js $ver - macOS asks for your password (the one you use to log in)."
  sudo installer -pkg "$pkg" -target / >/dev/null
}

install_git_linux() {
  if has apt-get; then say "Installing Git (asks for your password)."; sudo apt-get update -qq && sudo apt-get install -y git
  elif has dnf; then say "Installing Git (asks for your password)."; sudo dnf install -y git
  else warn "install Git with your package manager, then run this again"; return 1; fi
}

install_node_linux() {
  local ver arch file archive dest
  case "$(uname -m)" in x86_64|amd64) arch=x64 ;; aarch64|arm64) arch=arm64 ;; *) warn "no Node.js build for $(uname -m) - install Node.js 20 or later yourself"; return 1 ;; esac
  ver="$(latest_lts)" || { warn "cannot reach nodejs.org"; return 1; }
  file="node-$ver-linux-$arch.tar.xz"
  say "Downloading Node.js $ver into ~/.local (no password needed)."
  archive="$(node_download "$ver" "$file")" || return 1
  dest="$HOME/.local/lib/nodejs"
  mkdir -p "$dest" "$HOME/.local/bin"
  tar -xJf "$archive" -C "$dest" || return 1
  for b in node npm npx; do ln -sf "$dest/node-$ver-linux-$arch/bin/$b" "$HOME/.local/bin/$b"; done
  case ":$PATH:" in *":$HOME/.local/bin:"*) ;; *)
    export PATH="$HOME/.local/bin:$PATH"
    printf '\n# Node.js for ipayout\nexport PATH="$HOME/.local/bin:$PATH"\n' >> "$HOME/.profile"
    warn "added ~/.local/bin to your PATH in ~/.profile (open a new terminal to use it)" ;;
  esac
}

# npx keeps a package in <npm cache>/_npx/<first 16 hex of sha512("<name>@<version>")>
ado_npx_dir() {
  local cache="${npm_config_cache:-${NPM_CONFIG_CACHE:-$HOME/.npm}}" h
  if has sha512sum; then h="$(printf '%s' "$ADO_PACKAGE" | sha512sum | cut -c1-16)"
  elif has shasum; then h="$(printf '%s' "$ADO_PACKAGE" | shasum -a 512 | cut -c1-16)"
  else return 1; fi
  printf '%s\n' "$cache/_npx/$h"
}

# Claude Code gives a server about 30 seconds to start; a first download cut off there leaves npm's folder broken.
# So: download now, after moving a broken earlier copy aside (renamed, not deleted).
download_ado() {
  local dir aside
  if dir="$(ado_npx_dir)" && [ -d "$dir" ] && [ ! -f "$dir/package.json" ]; then
    aside="$dir.broken-$(date +%Y%m%d%H%M%S)"
    mv "$dir" "$aside" && warn "moved a broken earlier download aside: $aside"
  fi
  say "Downloading Microsoft's Azure DevOps MCP server (first time: up to a minute)."
  if npx -y "$ADO_PACKAGE" --help >/dev/null 2>&1; then ok "Azure DevOps MCP server: $ADO_PACKAGE"
  else warn "the download did not finish - /ipayout:setup tries again (a company proxy? ask IT to allow registry.npmjs.org)"; fi
}

# name|how to open|profile folder, per system
browser_list() {
  local base
  if [ "$(uname -s)" = "Darwin" ]; then
    base="$HOME/Library/Application Support"
    printf '%s\n' "Google Chrome|Google Chrome|$base/Google/Chrome" "Microsoft Edge|Microsoft Edge|$base/Microsoft Edge" "Brave|Brave Browser|$base/BraveSoftware/Brave-Browser" "Arc|Arc|$base/Arc/User Data"
  else
    base="${XDG_CONFIG_HOME:-$HOME/.config}"
    printf '%s\n' "Google Chrome|google-chrome|$base/google-chrome" "Microsoft Edge|microsoft-edge|$base/microsoft-edge" "Brave|brave-browser|$base/BraveSoftware/Brave-Browser" "Chromium|chromium|$base/chromium"
  fi
}
has_profile() { [ -d "$1/Default" ] || ls -d "$1"/Profile\ * >/dev/null 2>&1; }
has_extension() { local p; for p in "$1/Default" "$1"/Profile\ *; do [ -d "$p/Extensions/$EXT_ID" ] && return 0; done; return 1; }
open_in() { # $1 = how to open ("" = the default browser)
  if [ "$(uname -s)" = "Darwin" ]; then if [ -n "$1" ]; then open -a "$1" "$STORE_URL"; else open "$STORE_URL"; fi
  elif [ -n "$1" ] && has "$1"; then ("$1" "$STORE_URL" >/dev/null 2>&1 &)
  else xdg-open "$STORE_URL" >/dev/null 2>&1; fi
}

# The Claude browser extension: ipayout reads Azure DevOps in your signed-in browser through it. A browser only lets
# a person add an extension, so this opens its page in the right browser and waits until it is there.
install_extension() {
  local names="" opens="" dirs="" n=0 line name how dir with="" pick=1 i=0 waited=0 tty=""
  if (exec < /dev/tty) 2>/dev/null; then tty=1; fi # a person at a terminal (not CI, not a pipe without one)
  while IFS='|' read -r name how dir; do
    has_profile "$dir" || continue
    n=$((n + 1)); names="$names$name\n"; opens="$opens$how\n"; dirs="$dirs$dir\n"
    if has_extension "$dir"; then with="${with:+$with, }$name"; fi
  done <<EOF2
$(browser_list)
EOF2
  if [ -n "$with" ]; then ok "Claude extension: in $with"; return 0; fi
  if [ "${IPAYOUT_INSTALL_EXTENSION:-on}" = "off" ]; then warn "Claude extension: skipped (IPAYOUT_INSTALL_EXTENSION=off)"; return 0; fi
  if [ "$(uname -s)" != "Darwin" ] && [ -z "${DISPLAY:-}${WAYLAND_DISPLAY:-}" ]; then warn "no desktop here - install the Claude extension in the browser on the computer you work at"; return 0; fi
  if [ "$n" -gt 1 ] && [ -n "$tty" ]; then
    echo "  Which browser do you use for Azure DevOps?"
    printf "$names" | while IFS= read -r name; do i=$((i + 1)); echo "    [$i] $name"; done
    printf '  Number (Enter = 1): ' > /dev/tty
    read -r pick < /dev/tty || pick=1
    case "$pick" in ''|*[!0-9]*) pick=1 ;; esac
    [ "$pick" -ge 1 ] && [ "$pick" -le "$n" ] || pick=1
  fi
  name="$(printf "$names" | sed -n "${pick}p")"; how="$(printf "$opens" | sed -n "${pick}p")"; dir="$(printf "$dirs" | sed -n "${pick}p")"
  say "Opening the Claude extension in ${name:-your browser}."
  if ! open_in "$how"; then warn "could not open it - open $STORE_URL in Chrome or Edge"; return 0; fi
  echo "      Click: Add to Chrome -> Add extension (Edge: Allow extensions from other stores -> Allow -> Get)."
  echo "      Then pin it (puzzle icon -> pin Claude), click it, sign in with your Claude account,"
  echo "      and accept the terms and every pop-up until the extension shows its chat."
  [ -n "$dir" ] && [ -n "$tty" ] || return 0
  echo "      Waiting until it is added (up to 5 minutes; press Enter to skip)..."
  until has_extension "$dir"; do
    if read -r -t 3 _ < /dev/tty 2>/dev/null; then break; fi
    waited=$((waited + 3)); [ "$waited" -ge 300 ] && break
  done
  if has_extension "$dir"; then ok "Claude extension: added to $name"; else warn "Claude extension: not added yet - /ipayout:start opens its page again"; fi
}

main() {
  local os failed=0 added=0
  os="$(uname -s)"
  say "Checking this computer: Git, and Node.js $MIN_NODE or later."
  if git_works; then ok "Git: $(git --version)"; fi
  if [ "$(node_major)" -ge "$MIN_NODE" ]; then ok "Node.js: $(node --version)"
  elif [ "$(node_major)" -gt 0 ]; then warn "Node.js $(node_major) is too old - ipayout needs $MIN_NODE or later."; fi

  if ! git_works; then
    if [ "$os" = "Darwin" ]; then install_git_mac; else install_git_linux; fi
    if git_works; then ok "Git: $(git --version)"; else warn "Git did not install."; failed=1; fi
  fi
  if [ "$(node_major)" -lt "$MIN_NODE" ]; then
    if [ "$os" = "Darwin" ]; then install_node_mac; else install_node_linux; fi
    hash -r 2>/dev/null || true
    if [ "$(node_major)" -ge "$MIN_NODE" ]; then ok "Node.js: $(node --version)"; else warn "Node.js $MIN_NODE or later did not install."; failed=1; fi
  fi
  if [ "$failed" -ne 0 ]; then warn "Fix the item above (or ask IT), then run this command again."; return 1; fi
  download_ado

  # Claude Code in a terminal or VS Code has the `claude` command: add the plugin now. The desktop app adds it in
  # its Plugins screen (step 2 below).
  if has claude; then
    if claude plugin list 2>/dev/null | grep -q "$PLUGIN_ID"; then
      say "Updating the ipayout plugin to the newest version."
      claude plugin marketplace update "$MARKETPLACE_NAME" && claude plugin update "$PLUGIN_ID" && added=1
    else
      say "Adding the ipayout plugin to Claude Code."
      if ! claude plugin marketplace list 2>/dev/null | grep -q "$MARKETPLACE_NAME"; then claude plugin marketplace add "$MARKETPLACE"; fi
      claude plugin install "$PLUGIN_ID" && added=1
    fi
    if [ "$added" -eq 1 ]; then ok "ipayout plugin installed and up to date"; else warn "the plugin was not added here - add it in Claude (step 2)"; fi
  fi
  install_extension

  printf '\n'
  say "Done. Next:"
  echo "  1. Quit Claude completely and open it again (it finds Git and Node.js only after that):"
  echo "     desktop app - Claude menu -> Quit (Cmd+Q); terminal or VS Code - close and reopen it."
  if [ "$added" -eq 1 ]; then
    echo "  2. ipayout is installed. Desktop app: if it is not under Plugins, add it there: Add marketplace -> $MARKETPLACE."
  else
    echo "  2. Desktop app: Code tab -> + -> Plugins -> Add marketplace -> $MARKETPLACE -> install ipayout."
    echo "     Terminal or VS Code: /plugin marketplace add $MARKETPLACE, then /plugin install $PLUGIN_ID"
  fi
  echo "  3. In Claude type /chrome and turn on Enabled by default (connects the browser extension; once)."
  echo "  4. Type /ipayout:start - Claude does the rest: your organization and board project, the sign-ins."
}

main "$@"
