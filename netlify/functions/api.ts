import type { Config, Context } from "@netlify/functions";
import { asc, desc, eq, gte, sql } from "drizzle-orm";
import { db } from "../../db/index.js";
import { orders, availability, meetings, notices, users } from "../../db/schema.js";
import { notifyNewOrder, removeSubscription, saveSubscription, vapidKeys } from "../lib/push.js";
import { currentUser, handleAuth, nameKey } from "../lib/auth.js";

type Field = { type: "text" | "bool" | "date" | "datetime"; required?: boolean; oneOf?: string[]; max?: number };

const PRIORITIES = ["baja", "normal", "alta", "urgente"];
const ORDER_STATUS = ["pendiente", "en_progreso", "completada"];
const AVAIL_STATUS = ["disponible", "parcial", "no_disponible"];

const resources = {
  orders: {
    table: orders,
    fields: {
      title: { type: "text", required: true, max: 200 },
      description: { type: "text", max: 5000 },
      location: { type: "text", max: 200 },
      assignee: { type: "text", max: 200 },
      priority: { type: "text", oneOf: PRIORITIES },
      status: { type: "text", oneOf: ORDER_STATUS },
      dueDate: { type: "date" },
    } as Record<string, Field>,
    list: () =>
      db
        .select()
        .from(orders)
        .orderBy(
          sql`case ${orders.status} when 'completada' then 1 else 0 end`,
          sql`case ${orders.priority} when 'urgente' then 0 when 'alta' then 1 when 'normal' then 2 else 3 end`,
          sql`${orders.dueDate} asc nulls last`,
          desc(orders.createdAt),
        ),
  },
  availability: {
    table: availability,
    fields: {
      person: { type: "text", required: true, max: 100 },
      day: { type: "date", required: true },
      status: { type: "text", oneOf: AVAIL_STATUS },
      startTime: { type: "text", max: 10 },
      endTime: { type: "text", max: 10 },
      note: { type: "text", max: 500 },
    } as Record<string, Field>,
    list: () =>
      db
        .select()
        .from(availability)
        .where(gte(availability.day, sql`current_date - 1`))
        .orderBy(asc(availability.day), asc(availability.person)),
  },
  meetings: {
    table: meetings,
    fields: {
      title: { type: "text", required: true, max: 200 },
      startsAt: { type: "datetime", required: true },
      location: { type: "text", max: 200 },
      attendees: { type: "text", max: 1000 },
      notes: { type: "text", max: 5000 },
    } as Record<string, Field>,
    list: () => db.select().from(meetings).orderBy(asc(meetings.startsAt)),
  },
  notices: {
    table: notices,
    fields: {
      title: { type: "text", required: true, max: 200 },
      body: { type: "text", max: 5000 },
      pinned: { type: "bool" },
    } as Record<string, Field>,
    list: () => db.select().from(notices).orderBy(desc(notices.pinned), desc(notices.createdAt)),
  },
};

type ResourceName = keyof typeof resources;

class BadRequest extends Error {}

function clean(input: unknown, fields: Record<string, Field>, partial: boolean) {
  if (!input || typeof input !== "object") throw new BadRequest("Datos inválidos");
  const body = input as Record<string, unknown>;
  const out: Record<string, unknown> = {};
  for (const [key, f] of Object.entries(fields)) {
    if (!(key in body)) {
      if (f.required && !partial) throw new BadRequest(`Falta el campo «${key}»`);
      continue;
    }
    let v = body[key];
    if (f.type === "bool") {
      out[key] = Boolean(v);
      continue;
    }
    if (v === null || v === undefined) v = "";
    if (typeof v !== "string") throw new BadRequest(`Valor inválido en «${key}»`);
    v = v.trim();
    if (f.required && !v) throw new BadRequest(`Falta el campo «${key}»`);
    if (f.max && (v as string).length > f.max) throw new BadRequest(`«${key}» es demasiado largo`);
    if (f.oneOf && v && !f.oneOf.includes(v as string)) throw new BadRequest(`Valor inválido en «${key}»`);
    if (f.type === "date") {
      if (!v) { out[key] = null; continue; }
      if (!/^\d{4}-\d{2}-\d{2}$/.test(v as string)) throw new BadRequest(`Fecha inválida en «${key}»`);
    }
    if (f.type === "datetime") {
      const d = new Date(v as string);
      if (Number.isNaN(d.getTime())) throw new BadRequest(`Fecha inválida en «${key}»`);
      out[key] = d;
      continue;
    }
    if (f.oneOf && !v) continue; // usa el valor por defecto
    out[key] = v;
  }
  return out;
}

type User = { id: number; name: string; nameKey: string };
type Order = typeof orders.$inferSelect;

// Los datos de una orden solo los cambia quien la creó; el avance, la persona asignada.
// Si nadie está asignado, el avance lo lleva quien la creó. Las órdenes antiguas sin autor quedan abiertas.
function orderAccess(o: Order, user: User) {
  const owner = nameKey(o.createdBy), assignee = nameKey(o.assignee);
  const canEdit = !owner || owner === user.nameKey;
  return { canEdit, canProgress: assignee ? assignee === user.nameKey : canEdit, mine: assignee === user.nameKey };
}

async function listOrders(user: User) {
  const [rows, people] = await Promise.all([
    resources.orders.list(),
    db.select({ nameKey: users.nameKey }).from(users),
  ]);
  const known = new Set(people.map((p) => p.nameKey));
  return rows.map((o) => ({
    ...o,
    ...orderAccess(o, user),
    assigneeKnown: !o.assignee || known.has(nameKey(o.assignee)),
  }));
}

// Devuelve el motivo por el que no se permite el cambio, o null si se permite.
function orderDenied(o: Order, user: User, values: Record<string, unknown> | null) {
  const access = orderAccess(o, user);
  const touchesData = !values || Object.keys(values).some((k) => k !== "status");
  if (touchesData && !access.canEdit) return `Solo ${o.createdBy} puede editar o eliminar esta orden`;
  if (values && "status" in values && !access.canProgress) {
    return `Solo ${o.assignee || o.createdBy} puede cambiar el avance de esta orden`;
  }
  return null;
}

async function handlePush(req: Request, user: User) {
  try {
    if (req.method === "GET") {
      return Response.json({ publicKey: (await vapidKeys()).publicKey }, { headers: { "Cache-Control": "no-store" } });
    }
    const body = await req.json().catch(() => null);
    if (req.method === "POST") {
      return (await saveSubscription({ ...body, person: user.name }))
        ? Response.json({ ok: true }, { status: 201 })
        : Response.json({ error: "Suscripción inválida" }, { status: 400 });
    }
    if (req.method === "DELETE") {
      return (await removeSubscription(body))
        ? Response.json({ ok: true })
        : Response.json({ error: "Suscripción inválida" }, { status: 400 });
    }
    return Response.json({ error: "Método no permitido" }, { status: 405 });
  } catch (err) {
    console.error(err);
    return Response.json({ error: "Error del servidor" }, { status: 500 });
  }
}

export default async (req: Request, context: Context) => {
  let user: User | null;
  try {
    if (context.params.resource === "auth" && !context.params.id) return await handleAuth(req, context);
    user = await currentUser(context);
  } catch (err) {
    console.error(err);
    return Response.json({ error: "Error del servidor" }, { status: 500 });
  }
  if (!user) return Response.json({ error: "Entra con tu nombre y tu PIN", login: true }, { status: 401 });
  if (context.params.resource === "push" && !context.params.id) return handlePush(req, user);
  if (context.params.resource === "people" && !context.params.id && req.method === "GET") {
    const people = await db.select({ name: users.name }).from(users).orderBy(asc(users.name));
    return Response.json(people.map((p) => p.name), { headers: { "Cache-Control": "no-store" } });
  }
  const name = context.params.resource as ResourceName;
  const res = resources[name];
  if (!res) return Response.json({ error: "No encontrado" }, { status: 404 });

  const idParam = context.params.id;
  const id = idParam ? Number(idParam) : null;
  if (idParam && (!Number.isInteger(id) || id! <= 0)) {
    return Response.json({ error: "Id inválido" }, { status: 400 });
  }
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const table = res.table as any;

  try {
    if (req.method === "GET" && !id) {
      return Response.json(name === "orders" ? await listOrders(user) : await res.list(), { headers: { "Cache-Control": "no-store" } });
    }
    if (req.method === "POST" && !id) {
      const values = clean(await req.json().catch(() => null), res.fields, false);
      if (name !== "availability") values.createdBy = user.name;
      if (name === "orders") delete values.status; // toda orden empieza sin iniciar
      const [row] = await db.insert(table).values(values).returning();
      if (name === "orders") {
        context.waitUntil(notifyNewOrder(row).catch((e) => console.error("notify failed", e)));
      }
      return Response.json(row, { status: 201 });
    }
    if ((req.method === "PATCH" || req.method === "PUT") && id) {
      const values = clean(await req.json().catch(() => null), res.fields, true);
      if (name === "orders") {
        const [order] = await db.select().from(orders).where(eq(orders.id, id));
        if (!order) return Response.json({ error: "Ya no existe (otra persona lo eliminó)" }, { status: 404 });
        const denied = orderDenied(order, user, values);
        if (denied) return Response.json({ error: denied }, { status: 403 });
      }
      const [row] = await db
        .update(table)
        .set({ ...values, updatedAt: new Date() })
        .where(eq(table.id, id))
        .returning();
      if (!row) return Response.json({ error: "Ya no existe (otra persona lo eliminó)" }, { status: 404 });
      return Response.json(row);
    }
    if (req.method === "DELETE" && id) {
      if (name === "orders") {
        const [order] = await db.select().from(orders).where(eq(orders.id, id));
        if (!order) return Response.json({ error: "Ya no existe (otra persona lo eliminó)" }, { status: 404 });
        const denied = orderDenied(order, user, null);
        if (denied) return Response.json({ error: denied }, { status: 403 });
      }
      const [row] = await db.delete(table).where(eq(table.id, id)).returning();
      if (!row) return Response.json({ error: "Ya no existe (otra persona lo eliminó)" }, { status: 404 });
      return Response.json({ ok: true });
    }
    return Response.json({ error: "Método no permitido" }, { status: 405 });
  } catch (err) {
    if (err instanceof BadRequest) return Response.json({ error: err.message }, { status: 400 });
    console.error(err);
    return Response.json({ error: "Error del servidor" }, { status: 500 });
  }
};

export const config: Config = {
  path: ["/api/:resource", "/api/:resource/:id"],
};
