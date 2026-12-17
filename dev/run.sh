#!/bin/sh
# Runs the plugin under `trek-plugin dev` against a local stand-in for Hammerhead:
#   npm run dev        then open http://localhost:4317/preview
#
# It runs in a copy of the plugin, kept in step every second (so editing server/ or client/
# still reloads), because dev writes .trek-dev/ and needs dev-fixtures.json next to the
# manifest. The copy starts empty each time: no login, nothing sent. Ctrl+C stops everything.
#
# Signing in without Hammerhead's page: the tab's "Sign in" opens the real Hammerhead login,
# which the stand-in does not have. Instead open the loginUrl from GET /api/tours, take its
# `state` and call /api/callback?code=dev&state=<state> (see the curl lines below).
set -eu
# Each background job gets a process group of its own, so the cleanup stops it with all its
# children: `node` may be a wrapper (lerd, mise, ...) that runs the real node as a child.
set -m

here=$(cd "$(dirname "$0")/.." && pwd)
work=$(mktemp -d)/send-to-karoo
port=${PORT:-4317}
export STUB_PORT=${STUB_PORT:-4318}

sync_copy() {
  rsync -a --delete --exclude .git --exclude node_modules --exclude dev --exclude .trek-dev \
    --exclude dev-fixtures.json --exclude plugin.zip "$here/" "$work/"
}

mkdir -p "$work"
sync_copy
ln -s "$here/node_modules" "$work/node_modules"
cp "$here/dev/dev-fixtures.json" "$work/dev-fixtures.json"

node "$here/dev/hammerhead-stub.mjs" &
stub=$!
(while sleep 1; do sync_copy; done) &
syncer=$!
dev=
cleanup() {
  trap - EXIT INT TERM
  for job in $stub $syncer $dev; do kill -TERM -- "-$job" 2>/dev/null || true; done
  rm -rf "$(dirname "$work")"
}
trap 'cleanup; exit 0' INT TERM
trap cleanup EXIT

cat <<EOF

  Sign in (in another terminal):
    state=\$(curl -s "http://127.0.0.1:$port/api/tours?tripId=1&origin=http://127.0.0.1:$port" \\
      | node -e 'console.log(new URL(JSON.parse(require("fs").readFileSync(0)).loginUrl).searchParams.get("state"))')
    curl -s -o /dev/null -w "%{redirect_url}\n" "http://127.0.0.1:$port/api/callback?code=dev&state=\$state"
  Dashboard hook:
    curl -s -X POST -H 'content-type: application/json' -d '[[1]]' http://127.0.0.1:$port/__dev/fire/hook/tripCardProvider/getCards

EOF

cd "$work"
# The stand-in listens on 127.0.0.1, which dev's egress guard refuses unless both of these allow it.
TREK_PLUGIN_ALLOW_PRIVATE_EGRESS=on NODE_OPTIONS="--import $here/dev/redirect-hammerhead.mjs" \
  NO_UPDATE_NOTIFIER=1 "$here/node_modules/.bin/trek-plugin" dev . --port "$port" &
dev=$!
wait $dev
