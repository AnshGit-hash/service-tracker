// Stand-in for `next/server` in the compiled command-line tools (setup-code, import, license-coverage).
// The standalone package keeps only the parts of `next` the server traced, and `next/server.js` itself is not among them, so the
// tools take the two classes they use straight from the traced files under next/dist. createRequire resolves them from the bundle's
// own location (/app/bin -> /app/node_modules) at run time. docker build smoke-runs every bundle, so a wrong path fails the build.
import { createRequire } from "node:module";

const require = createRequire(import.meta.url);
export const NextResponse = require("next/dist/server/web/spec-extension/response.js").NextResponse;
export const NextRequest = require("next/dist/server/web/spec-extension/request.js").NextRequest;
