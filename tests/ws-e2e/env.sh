# Local-only environment for the WS black-box run. Source it, then: node tests/ws-e2e/seed.mjs ; npx next dev -p 3300
export MONGODB_URI="mongodb://127.0.0.1:27018/?replicaSet=rs0"
export MONGODB_DB=ws_qa_test
export MONGODB_TALLY_URI="$MONGODB_URI"
export MONGODB_TALLY_DB=ws_qa_test
export JWT_SECRET_KEY=ws-qa-jwt-secret-0123456789abcdef0123
export MINIO_ENDPOINT=127.0.0.1 MINIO_PORT=9000 MINIO_ACCESS_KEY=dummy MINIO_SECRET_KEY=dummydummy MINIO_PUBLIC_URL=http://127.0.0.1:9000
export NEXT_TELEMETRY_DISABLED=1
export WS_BASE=${WS_BASE:-http://127.0.0.1:3300}
