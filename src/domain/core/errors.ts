/** A business-rule violation with a message safe to show to the user. */
export class DomainError extends Error {
  constructor(message: string, public readonly code = "rule_violation") {
    super(message);
    this.name = "DomainError";
  }
}

export function assert(cond: unknown, message: string, code?: string): asserts cond {
  if (!cond) throw new DomainError(message, code);
}

/** Turn a Postgres trigger exception (ERRCODE P0001) into a DomainError with its message. */
export function translateDbError(e: unknown): never {
  const err = e as { cause?: { code?: string; message?: string }; code?: string; message?: string };
  const cause = err?.cause ?? err;
  if (cause?.code === "P0001" && cause.message) throw new DomainError(cause.message, "db_rule");
  if (cause?.code === "23505") throw new DomainError("A record with the same number or key already exists.", "duplicate");
  throw e;
}
