import { createDb } from "../src/db/client";

await createDb({ migrate: true });
console.log("Migrations applied.");
process.exit(0);
