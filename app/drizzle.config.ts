import { defineConfig } from "drizzle-kit";

// Generating migrations does not need a database connection.
export default defineConfig({
  dialect: "postgresql",
  schema: "./src/db/schema.ts",
  out: "./drizzle",
  schemaFilter: ["app"],
});
