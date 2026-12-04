// Removes data left behind by an interrupted integration run. Only touches rows owned by
// users on the reserved natureguard.test domain.
import { closeDb } from "../src/db/client.js";
import { cleanTestData } from "../tests/integration/helpers.js";

await cleanTestData();
console.log("Test data on natureguard.test purged");
await closeDb();
