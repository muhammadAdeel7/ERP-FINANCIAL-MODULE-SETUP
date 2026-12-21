import { createDb } from "../src/db/client";
import { companies } from "../src/db/schema";
import { seedCompany } from "../src/db/seed";

const db = await createDb({ migrate: true });
const existing = await db.select().from(companies);
if (existing.length) {
  console.log(`Database already has ${existing.length} company(ies); skipping seed. Use "npm run db:reset" to start over.`);
} else {
  const { company, users } = await seedCompany(db, { demo: true });
  console.log(`Seeded ${company.legalName} with ${users.length} users, chart of accounts, FY2027, tax codes and demo data.`);
}
process.exit(0);
