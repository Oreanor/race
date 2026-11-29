#!/usr/bin/env bash
set -euo pipefail
umask 077

live=$1
stage=$2
base=$3
port=$4
release="$stage/release"
previous="$stage/previous"
unit=city-rider.service
next_unit=city-rider-next.service
stopped=0
success=0
files=(.next public src server deploy package.json package-lock.json next.config.ts tsconfig.json .deployed-commit .deployed-lock)

if [[ ! -d "$release" || "${stage%/*}" != "${live%/*}" || "${stage##*/}" != .city-rider-deploy.???????? ]]; then
    echo '[deploy] invalid staging directory' >&2
    exit 1
fi

healthy() {
    local code
    systemctl is-active --quiet "$unit" &&
        systemctl is-active --quiet "$next_unit" &&
        curl -fsS --max-time 2 -o /dev/null "$url/health" &&
        code=$(curl -sS --max-time 2 -o /dev/null -w '%{http_code}' "$url") &&
        [[ "$code" == 200 ]]
}

wait_for_game() {
    local attempt
    for attempt in {1..30}; do
        if healthy 2>/dev/null; then return 0; fi
        sleep 1
    done
    return 1
}

restore() {
    local entry
    sudo -n systemctl stop "$unit" "$next_unit" || return 1
    for entry in "${files[@]}"; do
        if [[ ! -e "$release/$entry" ]]; then
            mv -T -- "$live/$entry" "$release/$entry" || return 1
        fi
        if [[ -e "$previous/$entry" || -L "$previous/$entry" ]]; then
            mv -T -- "$previous/$entry" "$live/$entry" || return 1
        fi
    done
    sudo -n systemctl start "$unit" && wait_for_game
}

cleanup() {
    local status=$?
    trap - EXIT
    if (( stopped && ! success )); then
        echo '[deploy] activation failed, restoring the previous release' >&2
        if ! restore; then
            echo "[deploy] automatic recovery failed; files retained in $stage" >&2
            exit 1
        fi
        echo '[deploy] previous release is serving traffic'
    fi
    rm -rf -- "$stage"
    exit "$status"
}
trap cleanup EXIT
trap 'exit 130' INT
trap 'exit 143' HUP TERM

lock_dir="$HOME/.config/homeserver-systemd"
mkdir -p "$lock_dir" "$previous"
exec 9> "$lock_dir/operations.lock"
if ! flock -n 9; then
    echo '[deploy] another City Rider operation is running' >&2
    exit 1
fi

for service in "$unit" "$next_unit"; do
    if [[ "$(systemctl show --value -p WorkingDirectory "$service")" != "$live" ]]; then
        echo "[deploy] $service has a different working directory" >&2
        exit 1
    fi
done

test -s "$release/.next/BUILD_ID"
cp "$release/package-lock.json" "$release/.deployed-lock"
if [[ ! -x "$live/node_modules/.bin/next" ]] || ! cmp -s "$release/.deployed-lock" "$live/.deployed-lock"; then
    exec_start=$(systemctl show --value -p ExecStart "$next_unit")
    node=${exec_start#'{ path='}
    node=${node%%' ;'*}
    if [[ "$node" != /*/node || ! -x "$node" || ! -x "${node%/*}/npm" ]]; then
        echo "[deploy] could not find Node.js and npm from $next_unit" >&2
        exit 1
    fi
    echo '[deploy] installing Linux dependencies in staging'
    (cd "$release" && PATH="${node%/*}:$PATH" nice -n 10 npm ci --include=dev --no-audit --no-fund)
    files+=(node_modules)
fi
for entry in "${files[@]}"; do test -e "$release/$entry"; done

url="http://127.0.0.1:$port${base:-/}"
url=${url%/}
sudo -v
stopped=1
sudo -n systemctl stop "$unit" "$next_unit"
for entry in "${files[@]}"; do
    if [[ -e "$live/$entry" || -L "$live/$entry" ]]; then
        mv -T -- "$live/$entry" "$previous/$entry"
    fi
    mv -T -- "$release/$entry" "$live/$entry"
done
sudo -n systemctl start "$unit"
if ! wait_for_game; then
    echo "[deploy] City Rider did not come up at $url" >&2
    exit 1
fi
success=1
echo "[deploy] City Rider is healthy at $url"
