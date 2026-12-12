// Healthcheck for the mongo service (run by mongosh, no credentials on the command line).
// Healthy only when this node is the primary of replica set rs0. During the image's first-run init the temporary mongod has no
// replica set, so it is correctly reported as not ready.
const hello = db.hello();
if (hello.isWritablePrimary && hello.setName === "rs0") quit(0);

// First start: the set does not exist yet. Initiate it (needs the root user, created by the official init step).
try {
    db.getSiblingDB("admin").auth("root", process.env.MONGO_INITDB_ROOT_PASSWORD);
    try {
        rs.status();
    } catch (e) {
        rs.initiate({ _id: "rs0", members: [{ _id: 0, host: "mongo:27017" }] });
    }
} catch (e) {
    // Not ready for auth yet (init phase). The next check tries again.
}
quit(1);
