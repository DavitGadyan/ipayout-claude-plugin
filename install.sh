#!/usr/bin/env bash
# ipayout - first-time setup for macOS and Linux.
# The Claude app needs Git before it can add the plugin's marketplace, and the plugin needs Node.js 20 or later.
# The plugin cannot install them itself (it is not on the computer yet), so this script does: it installs what is
# missing, then adds the plugin when the `claude` command is available. Safe to run again.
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

  # Claude Code in a terminal or VS Code has the `claude` command: add the plugin now. The desktop app adds it in
  # its Plugins screen (step 2 below).
  if has claude; then
    say "Adding the ipayout plugin to Claude Code."
    if ! claude plugin marketplace list 2>/dev/null | grep -q "$MARKETPLACE_NAME"; then claude plugin marketplace add "$MARKETPLACE"; fi
    if claude plugin install "$PLUGIN_ID"; then ok "ipayout plugin installed"; added=1; else warn "the plugin was not added here - add it in Claude (step 2)"; fi
  fi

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
  echo "  3. Type /ipayout:start - Claude sets up the rest (your Azure DevOps organization, the browser extension)."
}

main "$@"
