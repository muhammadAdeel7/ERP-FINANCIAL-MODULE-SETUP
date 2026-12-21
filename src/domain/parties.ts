/** Customer / vendor master with Pakistani registration data (PDF §5 "Party table", Tier 0 item 5). */
import { and, eq } from "drizzle-orm";
import { z } from "zod";
import { parties } from "@/db/schema";
import type { Ctx } from "./core/context";
import { DomainError, assert, translateDbError } from "./core/errors";
import { audit } from "./core/audit";
import { requirePermission } from "./core/permissions";

const opt = (re: RegExp, msg: string) => z.string().trim().transform((v) => v || null).nullable().optional()
  .refine((v) => !v || re.test(v), msg);

export const partySchema = z.object({
  code: z.string().trim().min(1, "Code is required").max(20),
  legalName: z.string().trim().min(2, "Legal name is required"),
  isCustomer: z.boolean(),
  isVendor: z.boolean(),
  registrationType: z.enum(["company", "aop", "individual"]),
  ntn: opt(/^\d{7}-\d$/, "NTN format is 1234567-8"),
  strn: opt(/^\d{13}$/, "STRN is 13 digits"),
  cnic: opt(/^\d{5}-\d{7}-\d$/, "CNIC format is 12345-1234567-1"),
  provincialAuthority: z.enum(["FBR", "SRB", "PRA", "KPRA", "BRA", "ICT"]).nullable().optional(),
  provincialRegNo: z.string().trim().transform((v) => v || null).nullable().optional(),
  province: z.enum(["sindh", "punjab", "kp", "balochistan", "ict", "gb", "ajk", "foreign"]),
  isSalesTaxRegistered: z.boolean(),
  atlStatus: z.enum(["active", "inactive", "unknown"]),
  atlCheckedOn: z.string().transform((v) => v || null).nullable().optional(),
  isNonResident: z.boolean(),
  onSimulatedInvoiceRegister: z.boolean(),
  defaultWhtCategoryId: z.coerce.number().int().positive().nullable().optional(),
  creditLimit: z.string().trim().transform((v) => v || null).nullable().optional(),
  paymentTermsDays: z.coerce.number().int().min(0).max(365),
  email: z.string().trim().transform((v) => v || null).nullable().optional(),
  phone: z.string().trim().transform((v) => v || null).nullable().optional(),
  address: z.string().trim().transform((v) => v || null).nullable().optional(),
}).refine((p) => p.isCustomer || p.isVendor, { message: "Mark the party as a customer, a vendor, or both." })
  .refine((p) => !p.isSalesTaxRegistered || p.strn, { message: "A sales-tax registered party needs an STRN." })
  .refine((p) => p.registrationType !== "individual" || p.cnic || p.ntn || p.isNonResident, { message: "Individuals need a CNIC or NTN." });

export type PartyInput = z.input<typeof partySchema>;

export async function saveParty(ctx: Ctx, input: PartyInput, id?: number) {
  requirePermission(ctx, "master.edit");
  const parsed = partySchema.safeParse(input);
  if (!parsed.success) throw new DomainError(parsed.error.issues.map((i) => i.message).join(" "), "validation");
  const v = parsed.data;
  try {
    return await ctx.db.transaction(async (tx) => {
      if (id) {
        const [old] = await tx.select().from(parties).where(and(eq(parties.id, id), eq(parties.companyId, ctx.companyId)));
        assert(old, "Party not found.");
        await tx.update(parties).set(v).where(eq(parties.id, id));
        await audit(tx, ctx, { entity: "party", entityId: id, action: "update", oldValues: old, newValues: v });
        return id;
      }
      const [row] = await tx.insert(parties).values({ ...v, companyId: ctx.companyId }).returning({ id: parties.id });
      await audit(tx, ctx, { entity: "party", entityId: row.id, action: "create", newValues: v });
      return row.id;
    });
  } catch (e) { translateDbError(e); }
}
