/**
 * Crea un usuario del panel o restablece su contraseña. La contraseña se pide por consola
 * (sin eco) o se lee de stdin si no hay terminal; nunca se pasa como argumento.
 *
 * Uso (desde la raíz del repo):
 *   docker compose -f compose.yml -f compose.dev.yml run --rm panel \
 *     npm run user:create -- --username admin --name "Administrador" --role ADMIN
 *   ... --username admin --reset-password      # nueva contraseña + cierra sus sesiones
 *   ... --temporary                            # no pide contraseña: genera una provisoria al azar, la muestra
 *                                              # una vez y obliga a cambiarla al entrar (p. ej. si se perdió la
 *                                              # del primer administrador)
 */
import { createInterface } from "node:readline";
import { parseArgs } from "node:util";
import pg from "pg";
import { hashPassword, validateNewPassword } from "../src/lib/auth/password";
import { generateTemporaryPassword } from "../src/lib/auth/temporary-password";
import { isRole, ROLES } from "../src/lib/auth/permissions";
import { USERNAME_PATTERN } from "../src/lib/validation/auth";

function fail(message: string): never {
  console.error(`ERROR: ${message}`);
  process.exit(1);
}

/** Lee una línea sin mostrar lo que se escribe (TTY) o directamente de stdin (sin TTY). */
function promptHidden(question: string): Promise<string> {
  return new Promise((resolve) => {
    const rl = createInterface({ input: process.stdin, output: process.stdout, terminal: process.stdin.isTTY });
    if (process.stdin.isTTY) {
      process.stdout.write(question);
      // Silencia el eco de los caracteres tipeados.
      (rl as unknown as { _writeToOutput: (s: string) => void })._writeToOutput = () => undefined;
    }
    rl.question(process.stdin.isTTY ? "" : "", (answer) => {
      rl.close();
      if (process.stdin.isTTY) process.stdout.write("\n");
      resolve(answer);
    });
  });
}

let stdinLines: string[] | null = null;
async function readPassword(question: string): Promise<string> {
  if (process.stdin.isTTY) return promptHidden(question);
  // Sin terminal: se esperan dos líneas por stdin (contraseña y confirmación).
  if (!stdinLines) {
    const chunks: Buffer[] = [];
    for await (const chunk of process.stdin) chunks.push(chunk as Buffer);
    stdinLines = Buffer.concat(chunks).toString("utf8").split(/\r?\n/);
  }
  return stdinLines.shift() ?? "";
}

async function main() {
  const { values } = parseArgs({
    options: {
      username: { type: "string" },
      name: { type: "string" },
      role: { type: "string" },
      "reset-password": { type: "boolean", default: false },
      temporary: { type: "boolean", default: false },
    },
    strict: true,
  });

  const username = values.username?.trim().toLowerCase() ?? "";
  if (!USERNAME_PATTERN.test(username)) {
    fail("--username obligatorio: 3 a 32 caracteres, minúsculas, números, punto, guion o guion bajo.");
  }
  const reset = values["reset-password"];
  if (!reset) {
    if (!values.name?.trim()) fail("--name obligatorio (nombre visible).");
    if (!isRole(values.role)) fail(`--role obligatorio: ${ROLES.join(", ")}.`);
  }

  const temporary = values.temporary;
  let password: string;
  if (temporary) {
    password = generateTemporaryPassword();
  } else {
    password = await readPassword("Contraseña: ");
    const problem = validateNewPassword(password);
    if (problem) fail(problem);
    const confirmation = await readPassword("Repetí la contraseña: ");
    if (confirmation !== password) fail("Las contraseñas no coinciden.");
  }

  const passwordHash = await hashPassword(password);
  const client = new pg.Client({ application_name: "panel-create-user" });
  await client.connect();
  try {
    await client.query("BEGIN");
    if (reset) {
      const result = await client.query<{ id: string }>(
        `UPDATE users SET password_hash = $2, must_change_password = $3, password_changed_at = now(), version = version + 1
          WHERE username = $1 AND deleted_at IS NULL RETURNING id`,
        [username, passwordHash, temporary],
      );
      const id = result.rows[0]?.id;
      if (!id) fail(`No existe el usuario "${username}".`);
      await client.query("DELETE FROM sessions WHERE user_id = $1", [id]);
      await client.query(
        `INSERT INTO audit_log (actor_type, action, entity_type, entity_id)
         VALUES ('SYSTEM', 'user.password_reset', 'user', $1)`,
        [id],
      );
      await client.query("COMMIT");
      console.log(`Contraseña de "${username}" actualizada. Sus sesiones abiertas se cerraron.`);
      if (temporary) printTemporary(username, password);
    } else {
      const existing = await client.query("SELECT 1 FROM users WHERE username = $1 AND deleted_at IS NULL", [username]);
      if (existing.rowCount) fail(`Ya existe el usuario "${username}". Usá --reset-password para cambiar su contraseña.`);
      const result = await client.query<{ id: string }>(
        `INSERT INTO users (username, display_name, password_hash, role, must_change_password)
         VALUES ($1, $2, $3, $4, $5) RETURNING id`,
        [username, values.name!.trim(), passwordHash, values.role, temporary],
      );
      await client.query(
        `INSERT INTO audit_log (actor_type, action, entity_type, entity_id, after_data)
         VALUES ('SYSTEM', 'user.create', 'user', $1, jsonb_build_object('username', $2::text, 'role', $3::text))`,
        [result.rows[0]!.id, username, values.role],
      );
      await client.query("COMMIT");
      console.log(`Usuario "${username}" creado con rol ${values.role}.`);
      if (temporary) printTemporary(username, password);
    }
  } catch (error) {
    await client.query("ROLLBACK").catch(() => undefined);
    throw error;
  } finally {
    await client.end();
  }
}

/** La contraseña provisoria se muestra una sola vez y solo en esta terminal (no queda en ningún archivo). */
function printTemporary(username: string, password: string) {
  console.log(`\n  Usuario:               ${username}\n  Contraseña provisoria: ${password}\n`);
  console.log("Al entrar, el panel va a pedir que se elija una contraseña propia.");
}

main().catch((error: unknown) => {
  fail(error instanceof Error ? error.message : "error desconocido");
});
