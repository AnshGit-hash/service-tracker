// lib/models/plan.model.ts
// Plan templates (collection `planTemplates`, docs/ARCHITECTURE.md P2.2.1).
import { ObjectId } from "mongodb";
import type { LimitKey, ModuleKey } from "@/lib/modules/registry";

export interface LifecycleConfig {
    /** Days after the expiry date during which everything still works. */
    graceDays: number;
    /** Days after the grace period during which the firm can only view and export. */
    readOnlyDays: number;
}

/** `null` = unlimited, `0` = none allowed. */
export type LimitValues = Partial<Record<LimitKey, number | null>>;
export type ModuleValues = Partial<Record<ModuleKey, boolean>>;

/** The values a template contributes to a firm. */
export interface PlanValues {
    modules: ModuleValues;
    limits: LimitValues;
    lifecycle: LifecycleConfig;
}

export interface PlanTemplateSeed extends PlanValues {
    key: string;
    name: string;
    description: string;
    /** System templates (Legacy) cannot be renamed, archived or deleted. */
    system: boolean;
    archived: boolean;
    version: number;
}

export interface PlanTemplate extends PlanTemplateSeed {
    _id: ObjectId;
    createdAt: Date;
    updatedAt: Date;
    updatedBy?: ObjectId;
}
