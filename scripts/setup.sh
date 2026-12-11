#!/bin/sh
# Sets up what Piston's desktop app needs on macOS and Linux, then starts it.
# Run from the repo root:  npm run setup:unix     (or: sh scripts/setup.sh)
#
# It installs the Linux system libraries through your package manager (it asks for sudo), installs Rust with rustup
# if missing, then runs `npm install` and `npm run app`. Node.js 20.19 or newer must already be installed; this script
# does not install it, because how you manage Node (nvm, fnm, brew, distro) is yours to choose.
# Tested on Ubuntu (CI runs the same checks). Not tested on macOS or Fedora/Arch by hand.
set -eu
cd "$(dirname "$0")/.."

have() { command -v "$1" >/dev/null 2>&1; }
need_new_shell=0

if ! have node; then
  echo "Node.js 20.19 or newer is required. Install it from https://nodejs.org, brew, nvm or your package manager, then run this again." >&2
  exit 1
fi
node_ok=$(node -e 'const [a,b]=process.versions.node.split(".").map(Number);console.log(a>20||(a===20&&b>=19)?1:0)')
if [ "$node_ok" != 1 ]; then
  echo "Node.js $(node -v) is too old. Piston needs 20.19 or newer." >&2
  exit 1
fi

case "$(uname -s)" in
  Darwin)
    if ! xcode-select -p >/dev/null 2>&1; then
      echo "Installing the Xcode command line tools (a window will open; finish it, then run this again)..."
      xcode-select --install || true
      exit 0
    fi
    ;;
  Linux)
    if have apt-get; then
      echo "Installing system libraries with apt (sudo)..."
      sudo apt-get update
      sudo apt-get install -y build-essential curl pkg-config libwebkit2gtk-4.1-dev libgtk-3-dev libssl-dev librsvg2-dev libdbus-1-dev libayatana-appindicator3-dev
    elif have dnf; then
      echo "Installing system libraries with dnf (sudo)..."
      sudo dnf install -y webkit2gtk4.1-devel gtk3-devel openssl-devel librsvg2-devel dbus-devel libappindicator-gtk3-devel pkgconf-pkg-config gcc gcc-c++ make curl
    elif have pacman; then
      echo "Installing system libraries with pacman (sudo)..."
      sudo pacman -S --needed --noconfirm webkit2gtk-4.1 gtk3 openssl librsvg dbus libappindicator-gtk3 pkgconf base-devel curl
    else
      echo "Unknown Linux package manager. Install the Tauri prerequisites by hand, then run 'npm install && npm run app': https://tauri.app/start/prerequisites/" >&2
      exit 1
    fi
    ;;
  *)
    echo "Unsupported system $(uname -s). On Windows use: npm run setup:win" >&2
    exit 1
    ;;
esac

if ! have cargo; then
  echo "Installing Rust with rustup..."
  curl --proto '=https' --tlsv1.2 -sSf https://sh.rustup.rs | sh -s -- -y --profile minimal
  need_new_shell=1
fi
# shellcheck disable=SC1091
[ -f "$HOME/.cargo/env" ] && . "$HOME/.cargo/env"

npm install
if [ "$need_new_shell" = 1 ]; then
  echo "Rust was just installed. Open a new terminal (or run '. \$HOME/.cargo/env') for future sessions."
fi
npm run app
