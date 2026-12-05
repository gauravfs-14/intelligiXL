import { prisma } from "@/lib/prisma";
import { JobStatus, type Prisma } from "@/generated/prisma/client";
import { getSmartColumnQueue } from "@/lib/queue/smart-column-queue";

/** Creates a queued Job row and hands it to the worker. Every background
 * job type shares one queue; the worker dispatches on `jobType`. */
export async function enqueueJob(data: Omit<Prisma.JobUncheckedCreateInput, "status">) {
  const job = await prisma.job.create({ data: { ...data, status: JobStatus.QUEUED } });
  await getSmartColumnQueue().add(String(data.jobType).toLowerCase(), { jobId: job.id });
  return job;
}

export const ACTIVE_JOB_STATUSES = [JobStatus.QUEUED, JobStatus.RUNNING];
