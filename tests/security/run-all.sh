#!/bin/sh
# Re-runs the batch-1 security verification against a throwaway local stack.
# Prereqs: mongod on 127.0.0.1:27099 (temp dbpath), `node tests/security/mocks.mjs &`, and
#   . tests/security/env.sh && npx next dev -p 3100 &
set -e
cd "$(dirname "$0")/../.."
for f in a_auth b_data c_race e_misc f_retest g_extra; do node tests/security/$f.mjs; done
