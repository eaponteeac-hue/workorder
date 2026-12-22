import { createHash, randomBytes, scrypt, timingSafeEqual } from "node:crypto";
import { promisify } from "node:util";
import type { Context } from "@netlify/functions";
import { and, eq, gt, isNull, lt, or, sql } from "drizzle-orm";
import { db } from "../../db/index.js";
import { sessions, users } from "../../db/schema.js";

const COOKIE = "almacen_session";
const SESSION_DAYS = 365;
const MAX_ATTEMPTS = 5;
const LOCK_MINUTES = 15;

const derive = promisify(scrypt) as (pin: string, salt: Buffer, len: number) => Promise<Buffer>;
const sha256 = (s: string) => createHash("sha256").update(s).digest("hex");

// «José  Pérez», «jose perez» y «JOSE PEREZ» son la misma persona.
export function nameKey(name: string) {
  return name.normalize("NFKD").replace(/[\p{M}\p{Cf}]/gu, "").trim().replace(/\s+/g, " ").toLowerCase();
}

async function hashPin(pin: string) {
  const salt = randomBytes(16);
  return `${salt.toString("hex")}:${(await derive(pin, salt, 32)).toString("hex")}`;
}

async function checkPin(pin: string, stored: string) {
  const [salt, hash] = stored.split(":").map((h) => Buffer.from(h, "hex"));
  return timingSafeEqual(await derive(pin, salt, 32), hash);
}

export async function currentUser(context: Context) {
  const token = context.cookies.get(COOKIE);
  if (!token) return null;
  const [row] = await db
    .select({ id: users.id, name: users.name, nameKey: users.nameKey })
    .from(sessions)
    .innerJoin(users, eq(users.id, sessions.userId))
    .where(and(eq(sessions.tokenHash, sha256(token)), gt(sessions.expiresAt, new Date())));
  return row ?? null;
}

async function startSession(context: Context, userId: number) {
  const token = randomBytes(32).toString("base64url");
  const maxAge = SESSION_DAYS * 24 * 3600;
  await db.insert(sessions).values({ tokenHash: sha256(token), userId, expiresAt: new Date(Date.now() + maxAge * 1000) });
  context.cookies.set({ name: COOKIE, value: token, httpOnly: true, secure: true, sameSite: "Lax", path: "/", maxAge });
}

const fail = (status: number, error: string) => Response.json({ error }, { status });

export async function handleAuth(req: Request, context: Context) {
  if (req.method === "GET") {
    const user = await currentUser(context);
    return Response.json({ name: user?.name ?? null }, { headers: { "Cache-Control": "no-store" } });
  }
  if (req.method === "DELETE") {
    const token = context.cookies.get(COOKIE);
    if (token) await db.delete(sessions).where(eq(sessions.tokenHash, sha256(token)));
    context.cookies.delete({ name: COOKIE, path: "/" });
    return Response.json({ ok: true });
  }
  if (req.method !== "POST") return fail(405, "Método no permitido");

  const body = (await req.json().catch(() => null)) as Record<string, unknown> | null;
  const name = typeof body?.name === "string" ? body.name.trim().replace(/\s+/g, " ") : "";
  const pin = typeof body?.pin === "string" ? body.pin : "";
  const key = nameKey(name);
  if (!key || name.length > 100) return fail(400, "Escribe tu nombre");
  if (!/^\d{4,6}$/.test(pin)) return fail(400, "El PIN debe tener de 4 a 6 números");

  if (body?.mode === "register") {
    const [created] = await db
      .insert(users)
      .values({ name, nameKey: key, pinHash: await hashPin(pin) })
      .onConflictDoNothing({ target: users.nameKey })
      .returning();
    if (!created) return fail(409, "Ese nombre ya está en uso. Si eres tú, toca «Ya tengo PIN»; si no, añade tu apellido.");
    await startSession(context, created.id);
    return Response.json({ name: created.name }, { status: 201 });
  }

  const [found] = await db.select({ id: users.id }).from(users).where(eq(users.nameKey, key));
  if (!found) return fail(401, "Nadie se ha registrado con ese nombre. Toca «Crear mi PIN».");
  // El intento se cuenta antes de comprobar el PIN, para que no se pueda adivinar con muchos intentos a la vez.
  const [user] = await db
    .update(users)
    .set({
      failedAttempts: sql`case when ${users.lockedUntil} is not null then 1 else ${users.failedAttempts} + 1 end`,
      lockedUntil: sql`case when ${users.lockedUntil} is null and ${users.failedAttempts} + 1 >= ${MAX_ATTEMPTS} then now() + make_interval(mins => ${LOCK_MINUTES}) end`,
    })
    .where(and(eq(users.id, found.id), or(isNull(users.lockedUntil), lt(users.lockedUntil, sql`now()`))))
    .returning();
  if (!user) return fail(429, `Demasiados intentos. Espera ${LOCK_MINUTES} minutos y vuelve a probar.`);
  if (!(await checkPin(pin, user.pinHash))) return fail(401, "PIN incorrecto");
  await db.update(users).set({ failedAttempts: 0, lockedUntil: null }).where(eq(users.id, user.id));
  await startSession(context, user.id);
  return Response.json({ name: user.name });
}
