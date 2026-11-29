// Authorized release-operator command. Not exposed through MCP.
import { readFileSync } from "node:fs";
import { z } from "zod";
import { sql } from "drizzle-orm";
import { getDb, closeDbForWorkerShutdown } from "../src/db";

const input = z
  .object({
    integrationId: z.string().uuid(),
    tokenHash: z.string().regex(/^[a-f0-9]{64}$/),
    ownerEmail: z.string().email(),
    ownerFirstName: z.string().min(1),
  })
  .parse(JSON.parse(readFileSync(process.argv[2]!, "utf8")));
const capabilities = [
  "owner_api_discover",
  "owner_api_read",
  "owner_api_write",
];
async function main() {
  const receipt = await getDb().transaction(async (tx) => {
    const owners = await tx.execute(
      sql`select m.id,m.name,m.email from team_members m join team_roles r on r.id=m.role_id where m.active=true and r.slug='owner'`,
    );
    let matches = owners.filter(
      (o) =>
        String(o["email"]).toLowerCase() === input.ownerEmail.toLowerCase(),
    );
    if (!matches.length)
      matches = owners.filter(
        (o) =>
          String(o["name"]).trim().split(/\s+/)[0]?.toLowerCase() ===
          input.ownerFirstName.toLowerCase(),
      );
    if (matches.length !== 1) throw new Error("Ambiguous owner identity");
    const ownerId = String(matches[0]!["id"]);
    const rows =
      await tx.execute(sql`update agent_integrations set tools=(select jsonb_agg(distinct capability) from jsonb_array_elements(tools || ${JSON.stringify(capabilities)}::jsonb) capability)
      where id=${input.integrationId}::uuid and owner_id=${ownerId}::uuid and token_hash=${input.tokenHash} and approval_mode='owner_delegated' and revoked_at is null and expires_at>now() returning id,expires_at`);
    if (rows.length !== 1)
      throw new Error("Exact active owner-delegated connection not found");
    await tx.execute(sql`insert into audit_logs(actor_type,actor_label,auth_method,action,entity_type,entity_id,outcome,meta)
      values('system','Owner-requested business MCP expansion','service','agent.integration.enable_owner_business','agent_integration',${input.integrationId},'succeeded',${JSON.stringify({ ownerId, addedCapabilities: capabilities, tokenAndExpiryUnchanged: true })}::jsonb)`);
    return {
      id: rows[0]!["id"],
      expiresAt: rows[0]!["expires_at"],
      addedCapabilities: capabilities,
      tokenAndExpiryUnchanged: true,
    };
  });
  console.log(JSON.stringify(receipt));
}
main()
  .catch(() => {
    console.error(
      "Owner business access refresh failed; no partial transaction committed",
    );
    process.exitCode = 1;
  })
  .finally(() => closeDbForWorkerShutdown());
