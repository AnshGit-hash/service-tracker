// TEST key material for the license tests. Never import this from lib/** or app/**: CI fails a build whose output contains
// the marker below or the kid.
import { readFileSync } from "node:fs";
import { join } from "node:path";

export const SMARTCARE_TEST_LICENSE_KEY_FINGERPRINT = "SMARTCARE_TEST_LICENSE_KEY_FINGERPRINT";
export const TEST_KID = "sc-lic-test-1";

const dir = join(process.cwd(), "tests/lic/fixtures/test-keys");
export const TEST_PUBLIC_KEY_PEM = readFileSync(join(dir, "test-public.pem"), "utf8");
export const TEST_PRIVATE_KEY_PEM = readFileSync(join(dir, "test-private.pem"), "utf8");
export const OTHER_PRIVATE_KEY_PEM = readFileSync(join(dir, "other-private.pem"), "utf8");
