import { z } from "zod";
import type { FishboneData } from "../model/types";

const themeSchema = z.object({
  bg: z.string(),
  border: z.string(),
  text: z.string(),
});

const itemSchema = z.object({
  id: z.string(),
  label: z.string(),
  text: z.string(),
  time: z.string().optional(),
  sourceNoteId: z.string(),
});

const boneSchema = z.object({
  id: z.string(),
  axisId: z.string(),
  axisName: z.string(),
  filterSummary: z.string(),
  timeAnchor: z.string(),
  side: z.enum(["up", "down"]),
  title: z.string(),
  theme: themeSchema,
  items: z.array(itemSchema),
});

const timelineSchema = z.object({
  id: z.string(),
  time: z.string(),
  sortKey: z.number(),
  boneIds: z.array(z.string()),
});

const relationSchema = z.object({
  id: z.string(),
  from: z.string(),
  to: z.string(),
  type: z.enum(["wikilink", "cross-axis", "evolution"]),
  label: z.string().optional(),
});

const dataSchema = z.object({
  meta: z.object({
    topic: z.string(),
    generatedAt: z.string(),
    sourceNoteCount: z.number(),
    shape: z.enum(["expand", "converge"]),
    rules: z.unknown(),
    itemFormat: z.number().optional(),
    spread: z.number().min(0.8).max(1.5).optional(),
    /** Legacy three-tier value; still accepted for older files. */
    density: z.enum(["compact", "standard", "loose"]).optional(),
  }),
  timeline: z.array(timelineSchema),
  bones: z.array(boneSchema),
  relations: z.array(relationSchema),
});

/** Runtime validation of edited structures. */
export class StructureValidator {
  validate(data: FishboneData): string[] {
    const parsed = dataSchema.safeParse(data);
    if (!parsed.success) {
      return parsed.error.issues.map((issue) => `${issue.path.join(".")}: ${issue.message}`);
    }

    const errors: string[] = [];
    const timelineIds = new Set(data.timeline.map((node) => node.id));
    const knownIds = new Set<string>();
    for (const node of data.timeline) knownIds.add(node.id);
    for (const bone of data.bones) {
      knownIds.add(bone.id);
      for (const item of bone.items) knownIds.add(item.id);
    }

    for (const bone of data.bones) {
      if (!timelineIds.has(bone.timeAnchor)) {
        errors.push(`骨 ${bone.id} 的时间锚点无效`);
      }
    }
    for (const relation of data.relations) {
      if (!knownIds.has(relation.from)) errors.push(`连线 ${relation.id} 的起点无效`);
      if (!knownIds.has(relation.to)) errors.push(`连线 ${relation.id} 的终点无效`);
    }
    return errors;
  }
}
