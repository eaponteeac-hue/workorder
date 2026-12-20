import * as webpush from "web-push";
import { eq } from "drizzle-orm";
import { db } from "../../db/index.js";
import { appSettings, pushSubscriptions } from "../../db/schema.js";

type Keys = { publicKey: string; privateKey: string };
let cached: Keys | null = null;

// Las claves VAPID se crean una sola vez y se guardan en la base de datos,
// así no hay que configurar ningún secreto a mano.
export async function vapidKeys(): Promise<Keys> {
  if (cached) return cached;
  const [row] = await db.select().from(appSettings).where(eq(appSettings.key, "vapid"));
  if (row) return (cached = JSON.parse(row.value));
  const fresh = webpush.generateVAPIDKeys();
  await db.insert(appSettings).values({ key: "vapid", value: JSON.stringify(fresh) }).onConflictDoNothing();
  const [saved] = await db.select().from(appSettings).where(eq(appSettings.key, "vapid"));
  return (cached = JSON.parse(saved.value));
}

export async function saveSubscription(input: unknown) {
  const b = (input || {}) as Record<string, any>;
  const endpoint = b.subscription?.endpoint;
  const p256dh = b.subscription?.keys?.p256dh;
  const auth = b.subscription?.keys?.auth;
  if (![endpoint, p256dh, auth].every((v) => typeof v === "string" && v && v.length < 2000) || !/^https:\/\//.test(endpoint)) {
    return false;
  }
  const person = typeof b.person === "string" ? b.person.trim().slice(0, 100) : "";
  await db
    .insert(pushSubscriptions)
    .values({ endpoint, p256dh, auth, person })
    .onConflictDoUpdate({ target: pushSubscriptions.endpoint, set: { p256dh, auth, person } });
  return true;
}

export async function removeSubscription(input: unknown) {
  const endpoint = (input as Record<string, any> | null)?.endpoint;
  if (typeof endpoint !== "string") return false;
  await db.delete(pushSubscriptions).where(eq(pushSubscriptions.endpoint, endpoint));
  return true;
}

const PRIORITY: Record<string, string> = { baja: "Baja", normal: "Normal", alta: "Alta", urgente: "Urgente" };

// Avisa a todos los teléfonos suscritos, menos a quien creó la orden.
export async function notifyNewOrder(order: Record<string, any>) {
  const subs = await db.select().from(pushSubscriptions);
  const creator = String(order.createdBy || "").trim().toLowerCase();
  const targets = subs.filter((s) => !creator || s.person.trim().toLowerCase() !== creator);
  if (!targets.length) return;

  const { publicKey, privateKey } = await vapidKeys();
  const lines = [
    order.createdBy ? `De: ${order.createdBy}` : "",
    order.assignee ? `Para: ${order.assignee}` : "",
    `Prioridad: ${PRIORITY[order.priority] || order.priority}`,
    order.dueDate ? `Fecha límite: ${order.dueDate}` : "",
  ].filter(Boolean);
  const payload = JSON.stringify({
    title: `Nueva orden: ${order.title}`,
    body: lines.join(" · "),
    tag: `order-${order.id}`,
    url: "/#orders",
  });

  await Promise.all(
    targets.map((s) =>
      webpush
        .sendNotification({ endpoint: s.endpoint, keys: { p256dh: s.p256dh, auth: s.auth } }, payload, {
          vapidDetails: { subject: "https://workordersapp.netlify.app", publicKey, privateKey },
          TTL: 24 * 3600,
          urgency: order.priority === "urgente" ? "high" : "normal",
        })
        .catch(async (err) => {
          // El teléfono canceló la suscripción: se borra.
          if (err?.statusCode === 404 || err?.statusCode === 410) {
            await db.delete(pushSubscriptions).where(eq(pushSubscriptions.id, s.id));
          } else {
            console.error("push error", err?.statusCode, err?.body);
          }
        }),
    ),
  );
}
