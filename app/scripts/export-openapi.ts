// Writes the OpenAPI description to openapi.json so the frontend can generate typed clients.
// Importing the app registers every route; no server or database query is needed.
import { writeFileSync } from "node:fs";
import { createApp } from "../src/app.js";
import { closeDb } from "../src/db/client.js";
import { buildOpenApiDocument } from "../src/openapi/registry.js";

createApp();
writeFileSync("openapi.json", `${JSON.stringify(buildOpenApiDocument(), null, 2)}\n`);
console.log("openapi.json written");
await closeDb();
