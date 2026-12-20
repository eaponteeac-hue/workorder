import { pgTable, serial, text, timestamp, date, boolean } from "drizzle-orm/pg-core";

// Órdenes de trabajo
export const orders = pgTable("orders", {
  id: serial().primaryKey(),
  title: text().notNull(),
  description: text().notNull().default(""),
  location: text().notNull().default(""),
  assignee: text().notNull().default(""),
  priority: text().notNull().default("normal"), // baja | normal | alta | urgente
  status: text().notNull().default("pendiente"), // pendiente | en_progreso | completada
  dueDate: date("due_date"),
  createdBy: text("created_by").notNull().default(""),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
});

// Disponibilidad del equipo
export const availability = pgTable("availability", {
  id: serial().primaryKey(),
  person: text().notNull(),
  day: date().notNull(),
  status: text().notNull().default("disponible"), // disponible | parcial | no_disponible
  startTime: text("start_time").notNull().default(""),
  endTime: text("end_time").notNull().default(""),
  note: text().notNull().default(""),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
});

// Reuniones
export const meetings = pgTable("meetings", {
  id: serial().primaryKey(),
  title: text().notNull(),
  startsAt: timestamp("starts_at", { withTimezone: true }).notNull(),
  location: text().notNull().default(""),
  attendees: text().notNull().default(""),
  notes: text().notNull().default(""),
  createdBy: text("created_by").notNull().default(""),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
});

// Avisos
export const notices = pgTable("notices", {
  id: serial().primaryKey(),
  title: text().notNull(),
  body: text().notNull().default(""),
  pinned: boolean().notNull().default(false),
  createdBy: text("created_by").notNull().default(""),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
});
