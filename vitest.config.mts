import { fileURLToPath } from "node:url";
import { defineConfig } from "vitest/config";

/**
 * Tests for the serial purchase-date anchor (milestone WS). They need a MongoDB replica set (transactions):
 *   scripts/dev/start-test-replset.sh        # mongodb://127.0.0.1:27018/?replicaSet=rs0
 *   npm test
 * The database is wiped between tests, so it must be a throwaway local one: its name has to end in _test.
 */
// QA safety: no default pointing at a shared port. 27018 is another project's test server on some machines.
// Default is 27019 (this project's replica set per docs/TASKS.md); override with WS_TEST_MONGODB_URI.
const uri = process.env.WS_TEST_MONGODB_URI ?? "mongodb://127.0.0.1:27019/?replicaSet=rs0";
const dbName = process.env.WS_TEST_MONGODB_DB ?? "smartcare_ws_test";

if (!dbName.endsWith("_test")) {
    throw new Error(`Refusing to run: the test database name must end in _test (got "${dbName}").`);
}
if (!/^mongodb:\/\/(127\.0\.0\.1|localhost|\[::1\])[:/?]/.test(uri)) {
    throw new Error("Refusing to run: the test MongoDB must be a local server.");
}

export default defineConfig({
    resolve: { alias: { "@": fileURLToPath(new URL(".", import.meta.url)) } },
    test: {
        include: ["tests/ws/**/*.test.ts", "tests/lic/**/*.test.ts", "tests/unit/**/*.test.ts"],
        setupFiles: ["tests/ws/setup.ts"],
        env: {
            MONGODB_URI: uri,
            MONGODB_DB: dbName,
            MONGODB_TALLY_URI: uri,
            MONGODB_TALLY_DB: dbName,
            SERIAL_ANCHOR_MODE: "on",
            JWT_SECRET_KEY: "test-only-secret-test-only-secret-test-only",
            MINIO_ACCESS_KEY: "test",
            MINIO_SECRET_KEY: "test",
        },
        pool: "forks",
        fileParallelism: false,
        testTimeout: 30_000,
        hookTimeout: 30_000,
    },
});
