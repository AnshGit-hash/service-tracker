#!/usr/bin/env bash
# Start a throwaway single-node MongoDB replica set for tests (transactions need a replica set).
# Does NOT touch any mongod on the default port 27017.
#
# Usage: scripts/dev/start-test-replset.sh [start|stop|status]
# Env:   MONGO_RS_DBPATH (default: ./.tmp/mongo-rs)   data directory
#        MONGO_RS_PORT   (default: 27018)
#        MONGO_RS_NAME   (default: rs0)
# URI:   mongodb://127.0.0.1:27018/?replicaSet=rs0
set -euo pipefail
PORT="${MONGO_RS_PORT:-27018}"; RS="${MONGO_RS_NAME:-rs0}"
DBPATH="${MONGO_RS_DBPATH:-$(cd "$(dirname "$0")/../.." && pwd)/.tmp/mongo-rs}"
LOG="${DBPATH}.log"
SH="$(command -v mongosh || command -v mongo || true)"
cmd="${1:-start}"
case "$cmd" in
  start)
    mkdir -p "$DBPATH"
    if ! (echo > /dev/tcp/127.0.0.1/"$PORT") 2>/dev/null; then
      mongod --replSet "$RS" --port "$PORT" --dbpath "$DBPATH" --bind_ip 127.0.0.1 --fork --logpath "$LOG"
    fi
    [ -n "$SH" ] || { echo "mongosh not found; initiate manually: rs.initiate()"; exit 1; }
    "$SH" --quiet --port "$PORT" --eval "try{rs.status().ok}catch(e){rs.initiate({_id:'$RS',members:[{_id:0,host:'127.0.0.1:$PORT'}]}).ok}"
    echo "Ready: mongodb://127.0.0.1:$PORT/?replicaSet=$RS"
    ;;
  stop)
    mongod --dbpath "$DBPATH" --shutdown ;;
  status)
    "$SH" --quiet --port "$PORT" --eval "rs.status().ok" ;;
  *) echo "usage: $0 [start|stop|status]"; exit 2 ;;
esac
