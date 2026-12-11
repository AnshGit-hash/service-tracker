#!/bin/bash
# Runs once, on the very first start of an empty data volume (official image init hook). Creates the least-privilege
# application user. The app never uses the root account.
set -euo pipefail
mongosh --quiet admin --eval "
  db.createUser({
    user: 'smartcare',
    pwd: process.env.MONGO_APP_PASSWORD,
    roles: [
      { role: 'readWrite', db: 'smartcare' },
      { role: 'readWrite', db: 'smartcare_tally' }
    ]
  })
"
