#!/usr/bin/env bash
# Runs a Kev checkpoint (github.com/jaredpalmer/kev) on the host.
#
#   scripts/kev.sh                 Kev-0.8B on :8009
#   KEV_SIZE=4b scripts/kev.sh     Kev-4B on :8010
#   KEV_PORT=9000 scripts/kev.sh   custom port
#
# One kev.serve process holds one checkpoint, so each size you want to compare
# runs as its own server on its own port. Point the matching Kev URL on the
# Settings page (or KEV_0_8B_BASE_URL, KEV_4B_BASE_URL, …) at it.
#
# Uses MLX on Apple Silicon and CUDA/ROCm when there is a GPU. The first start
# downloads the base model and adapter from Hugging Face (~1.7 GB for 0.8B).
# shellcheck source=scripts/lib.sh
source "$(dirname "$0")/lib.sh"

KEV_SIZE="${KEV_SIZE:-0.8b}"
case "$KEV_SIZE" in
  0.8b) default_port=8009 ;;
  4b)   default_port=8010 ;;
  9b)   default_port=8011 ;;
  27b)  default_port=8012 ;;
  *)    die "KEV_SIZE must be one of 0.8b, 4b, 9b, 27b (got '$KEV_SIZE')." ;;
esac
KEV_PORT="${KEV_PORT:-$default_port}"
KEV_HOST="${KEV_HOST:-127.0.0.1}"
KEV_DIR="${KEV_DIR:-$ROOT_DIR/.data/kev}"
# Pinned so a Kev release can't change served probabilities under a study.
KEV_REF="${KEV_REF:-main}"

have uv || die "uv is not installed. Install it from https://docs.astral.sh/uv/ ('brew install uv')."
have git || die "git is not installed."

step "Kev source"
if [ ! -d "$KEV_DIR/.git" ]; then
  git clone --quiet https://github.com/jaredpalmer/kev.git "$KEV_DIR" || die "Couldn't clone the Kev repo."
  ok "cloned into $KEV_DIR"
else
  ok "using $KEV_DIR"
fi
if [ "$KEV_REF" != "main" ]; then
  git -C "$KEV_DIR" fetch --quiet origin "$KEV_REF" && git -C "$KEV_DIR" checkout --quiet "$KEV_REF" || die "Couldn't check out $KEV_REF."
fi
info "revision $(git -C "$KEV_DIR" rev-parse --short HEAD)"

step "Python environment"
( cd "$KEV_DIR" && uv sync --quiet --extra serve ) || die "uv sync failed in $KEV_DIR."
ok "ready"

step "Serving jaredpalmer/kev-$KEV_SIZE on http://$KEV_HOST:$KEV_PORT"
info "Settings → Kev → Kev-$KEV_SIZE URL: http://localhost:$KEV_PORT"
cd "$KEV_DIR" && exec uv run --extra serve python -m kev.serve --run "jaredpalmer/kev-$KEV_SIZE" --host "$KEV_HOST" --port "$KEV_PORT"
