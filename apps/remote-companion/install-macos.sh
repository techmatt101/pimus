#!/bin/sh
set -eu

applications_dir=$(cd "$1" && pwd -P)
app_name='Pimus Remote.app'
installed_app="$applications_dir/$app_name"
executable='Contents/MacOS/pimus-remote'
built_app="apps/remote-companion/src-tauri/${CARGO_TARGET_DIR:-target}/release/bundle/macos/$app_name"
case ${CARGO_TARGET_DIR:-} in
    /*) built_app="$CARGO_TARGET_DIR/release/bundle/macos/$app_name" ;;
esac

export PATH="$PATH:$HOME/.cargo/bin"
[ -x apps/remote-companion/node_modules/.bin/tauri ] || pnpm install --frozen-lockfile
pnpm --filter pimus-remote-companion tauri build --bundles app -- --locked

staging_dir=$(mktemp -d "$applications_dir/.pimus-remote.XXXXXX")
previous_app="$staging_dir/previous.app"
cleanup() {
    if [ -e "$previous_app" ] && [ ! -e "$installed_app" ]; then
        mv "$previous_app" "$installed_app" || {
            printf 'Previous install is at %s\n' "$previous_app" >&2
            return 1
        }
    fi
    rm -rf "$staging_dir"
}
trap cleanup EXIT
trap 'exit 1' HUP INT TERM
ditto "$built_app" "$staging_dir/$app_name"
test -x "$staging_dir/$app_name/$executable"

for pid in $(pgrep -U "$(id -u)" -x pimus-remote || true); do
    [ "$(ps -p "$pid" -o comm=)" = "$installed_app/$executable" ] || continue
    kill -TERM "$pid" 2>/dev/null || true
    remaining=10
    while [ "$(ps -p "$pid" -o comm=)" = "$installed_app/$executable" ]; do
        if [ "$remaining" -eq 0 ]; then
            echo 'Pimus Remote is still running. Quit it and retry make remote-install.' >&2
            exit 1
        fi
        sleep 1
        remaining=$((remaining - 1))
    done
done

if [ -e "$installed_app" ]; then
    mv "$installed_app" "$previous_app"
fi
mv "$staging_dir/$app_name" "$installed_app"
open "$installed_app"
