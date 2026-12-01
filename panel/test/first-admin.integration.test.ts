import { afterAll, describe, expect, it } from "vitest";
import { verifyPassword } from "@/lib/auth/password";
import { getPool } from "@/lib/db/pool";
import { createFirstAdminIfNoUsers, firstAdminBanner } from "@/lib/services/first-admin";
import { closeTestDb, INTEGRATION_ENABLED, testDb } from "./helpers";

// Necesita una base SIN usuarios: scripts/test-panel.sh lo corre primero y aparte (FIRST_ADMIN_TEST=1), antes de que
// los demás tests creen los suyos.
const ENABLED = INTEGRATION_ENABLED && process.env.FIRST_ADMIN_TEST === "1";

describe.skipIf(!ENABLED)("primer administrador de una instalación nueva (integración)", () => {
  afterAll(async () => {
    await closeTestDb();
    await getPool().end();
  });

  it("crea un único admin con contraseña provisoria aleatoria, aunque arranquen dos procesos a la vez", async () => {
    expect((await testDb().query("SELECT count(*)::int AS n FROM users")).rows[0].n).toBe(0);

    const results = await Promise.all([createFirstAdminIfNoUsers(), createFirstAdminIfNoUsers()]);
    const created = results.filter((r) => r !== null);
    expect(created).toHaveLength(1);
    const admin = created[0]!;
    expect(admin.username).toBe("admin");

    const rows = await testDb().query("SELECT role, must_change_password, password_hash FROM users");
    expect(rows.rows).toHaveLength(1);
    expect(rows.rows[0]).toMatchObject({ role: "ADMIN", must_change_password: true });
    expect(await verifyPassword(rows.rows[0].password_hash, admin.password)).toBe(true);
    expect(firstAdminBanner(admin)).toContain(admin.password);

    const audit = await testDb().query("SELECT after_data FROM audit_log WHERE action = 'user.first_admin'");
    expect(JSON.stringify(audit.rows)).not.toContain(admin.password);

    // Con usuarios ya creados no vuelve a hacer nada.
    expect(await createFirstAdminIfNoUsers()).toBeNull();
  });
});
