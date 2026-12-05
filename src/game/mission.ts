import { z } from 'zod';
import {
  disruptionSchema,
  personnelRoleIdSchema,
  vehicleKindSchema,
} from '../domain/schema/scenario';

/**
 * Missionsmodell (US-402, ADR-0017). Missionen sind Programmbestandteil, nicht Teil der
 * Szenariodatei; das Szenarioschema bleibt unverändert. Ziele beziehen sich auf Kennzahlen der
 * Replikationen (Schlüssel wie im Versuch) oder auf die abgeleiteten Kostenkennzahlen `game.*`.
 */

export const goalSchema = z.object({
  kpi: z.string().min(1),
  op: z.enum(['>=', '<=']),
  /** Absolutwert bzw. Faktor auf den Mittelwert der Ausgangslage (`relativeToBaseline`). */
  target: z.number(),
  relativeToBaseline: z.boolean(),
});

export const constraintSchema = z.discriminatedUnion('kind', [
  z.object({
    kind: z.literal('maxVehicles'),
    vehicleKind: vehicleKindSchema,
    count: z.number().int().nonnegative(),
  }),
  /** Obergrenze der Investitionen gegenüber der Ausgangslage in EUR (A-72). */
  z.object({ kind: z.literal('maxBudget'), eur: z.number().nonnegative() }),
  z.object({
    kind: z.literal('maxHeadcount'),
    role: personnelRoleIdSchema,
    shiftTypeId: z.string().min(1).optional(),
    count: z.number().int().nonnegative(),
  }),
  /** Schichtkalender (Schichtarten, Wochenplan, Pausen) darf nicht verändert werden. */
  z.object({ kind: z.literal('shiftPlanFixed') }),
  /** Objekte dürfen weder verschoben, gedreht noch gelöscht werden. */
  z.object({ kind: z.literal('fixedObjects'), objectIds: z.array(z.string().min(1)).min(1) }),
]);

const vehicleCostSchema = z.object({
  investEur: z.number().nonnegative(),
  operatingEurPerH: z.number().nonnegative(),
});

export const missionSchema = z.object({
  id: z.string().regex(/^[a-z0-9-]+$/),
  /** i18n-Schlüssel `mission.<id>.title` / `.brief` werden aus der ID gebildet. */
  baselineScenarioId: z.string().min(1),
  /**
   * Kostensätze der Fahrzeugarten für die Mission, solange das Demo-Szenario keine eigenen
   * Kostensätze trägt (A-72). Überschreibt `catalog.vehicleTypes[].costs` der Ausgangslage.
   */
  vehicleCosts: z.partialRecord(vehicleKindSchema, vehicleCostSchema).optional(),
  goals: z.array(goalSchema).min(1),
  constraints: z.array(constraintSchema),
  /** Störereignisse der Mission (US-403); ersetzen die geplanten Störungen der Ausgangslage. */
  disruptions: z.array(disruptionSchema).optional(),
  scoring: z.object({
    /** Punkte für die Zielerreichung, gleichmäßig auf die Ziele verteilt. */
    goalPoints: z.number().nonnegative(),
    /** Punkte für die Kosten je Einheit gegenüber der Ausgangslage. */
    costPoints: z.number().nonnegative(),
    /** Relative Kostenänderung, die die Kostenpunkte von 0 bis voll ausschöpft (± costSpan). */
    costSpan: z.number().positive(),
    /** Punkte für nicht ausgeschöpftes Investitionsbudget. */
    budgetPoints: z.number().nonnegative(),
  }),
});

export type Mission = z.infer<typeof missionSchema>;
export type MissionGoal = z.infer<typeof goalSchema>;
export type MissionConstraint = z.infer<typeof constraintSchema>;
