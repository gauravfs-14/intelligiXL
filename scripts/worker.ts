import "dotenv/config";
import { Worker, type Job } from "bullmq";
import { prisma } from "../src/lib/prisma";
import { JobType } from "../src/generated/prisma/client";
import { createRedisConnection } from "../src/lib/queue/connection";
import { SMART_COLUMN_QUEUE, type SmartColumnJobData } from "../src/lib/queue/smart-column-queue";
import { runGenerationJob } from "../src/lib/smart-columns/generate";
import { runEmbeddingJob } from "../src/lib/embeddings/compute";
import { runExperimentJob } from "../src/lib/evaluation/experiment";

const WORKER_CONCURRENCY = 3; // concurrent *jobs*; a generation job itself fans out across rows.

/** One queue for every background job; the Job row's type picks the runner. */
async function run(jobId: string) {
  const job = await prisma.job.findUnique({ where: { id: jobId }, select: { jobType: true } });
  if (!job) throw new Error(`Job ${jobId} no longer exists.`);
  switch (job.jobType) {
    case JobType.EMBEDDINGS:
      return runEmbeddingJob(jobId);
    case JobType.EXPERIMENT:
      return runExperimentJob(jobId);
    default:
      return runGenerationJob(jobId);
  }
}

const worker = new Worker<SmartColumnJobData>(
  SMART_COLUMN_QUEUE,
  async (job: Job<SmartColumnJobData>) => {
    console.log(`[worker] starting job ${job.data.jobId}`);
    await run(job.data.jobId);
    console.log(`[worker] finished job ${job.data.jobId}`);
  },
  { connection: createRedisConnection(), concurrency: WORKER_CONCURRENCY },
);

worker.on("failed", (job, err) => {
  console.error(`[worker] job ${job?.data.jobId} failed:`, err);
});

console.log("[worker] IntelligiXL worker started, waiting for jobs…");

for (const signal of ["SIGINT", "SIGTERM"] as const) {
  process.on(signal, async () => {
    console.log(`[worker] received ${signal}, shutting down…`);
    await worker.close();
    process.exit(0);
  });
}
