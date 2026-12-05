import { z } from "zod";
import { isStrategyId } from "@/lib/review-selection";
import { isEncoderId } from "@/lib/embeddings/encoders";

const strategyRun = z.object({
  id: z.string().refine(isStrategyId, "Unknown strategy."),
  key: z.string().max(80).optional(),
  label: z.string().max(80).optional(),
  params: z.record(z.string(), z.unknown()).optional(),
});

export const experimentConfigSchema = z.object({
  strategies: z.array(strategyRun).min(1).max(40),
  budgets: z.array(z.number().gt(0).max(1)).min(1).max(30),
  seeds: z.number().int().min(1).max(50),
  resamples: z.number().int().min(0).max(10_000),
  baseline: z.string(),
  primary: z.string().min(1),
  peers: z.array(z.string()).optional(),
  encoder: z.string().refine(isEncoderId).nullable(),
});
