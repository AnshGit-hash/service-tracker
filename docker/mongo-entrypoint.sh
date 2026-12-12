#!/bin/bash
# Mongo needs the replica-set keyfile owned by the mongodb user with mode 400. The installer puts it in
# docker/secrets/mongo-keyfile (mode 600, owned by the host user), so copy it to a path Mongo may use, then hand over to
# the official entrypoint (which creates the root user on first start and strips --replSet/--keyFile for that step).
set -euo pipefail
install -o mongodb -g mongodb -m 400 /run/secrets/mongo-keyfile /data/keyfile.rs
exec docker-entrypoint.sh "$@"
