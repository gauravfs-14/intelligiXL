-- AlterEnum
-- This migration adds more than one value to an enum.
-- With PostgreSQL versions 11 and earlier, this is not possible
-- in a single migration. This can be worked around by creating
-- multiple migrations, each migration adding only one value to
-- the enum.


ALTER TYPE "JobType" ADD VALUE 'SMART_COLUMN_COMPARISON';
ALTER TYPE "JobType" ADD VALUE 'EMBEDDINGS';
ALTER TYPE "JobType" ADD VALUE 'EXPERIMENT';

-- AlterTable
ALTER TABLE "Job" ADD COLUMN     "comparisonRunId" TEXT,
ADD COLUMN     "experimentId" TEXT,
ADD COLUMN     "label" TEXT;

-- AlterTable
ALTER TABLE "SmartColumn" ADD COLUMN     "referenceColumn" TEXT,
ADD COLUMN     "referenceMapping" JSONB;

-- CreateTable
CREATE TABLE "ComparisonRun" (
    "id" TEXT NOT NULL,
    "smartColumnVersionId" TEXT NOT NULL,
    "modelProvider" TEXT NOT NULL,
    "modelIdentifier" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "ComparisonRun_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "ComparisonPrediction" (
    "id" TEXT NOT NULL,
    "comparisonRunId" TEXT NOT NULL,
    "datasetRowId" TEXT NOT NULL,
    "status" "PredictionStatus" NOT NULL DEFAULT 'PENDING',
    "errorReason" "PredictionErrorReason",
    "predictedLabel" TEXT,
    "confidence" DOUBLE PRECISION,
    "probabilities" JSONB,
    "score" DOUBLE PRECISION,
    "modelVersion" TEXT,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "ComparisonPrediction_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "RowEmbedding" (
    "id" TEXT NOT NULL,
    "datasetId" TEXT NOT NULL,
    "datasetRowId" TEXT NOT NULL,
    "key" TEXT NOT NULL,
    "vector" BYTEA NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "RowEmbedding_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "ReviewPlan" (
    "id" TEXT NOT NULL,
    "smartColumnId" TEXT NOT NULL,
    "smartColumnVersionId" TEXT NOT NULL,
    "strategy" TEXT NOT NULL,
    "params" JSONB NOT NULL,
    "budget" INTEGER NOT NULL,
    "seed" INTEGER NOT NULL DEFAULT 0,
    "peerRunIds" TEXT[] DEFAULT ARRAY[]::TEXT[],
    "embeddingKey" TEXT,
    "items" JSONB NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "ReviewPlan_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "Experiment" (
    "id" TEXT NOT NULL,
    "workspaceId" TEXT NOT NULL,
    "smartColumnId" TEXT NOT NULL,
    "smartColumnVersionId" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "status" "JobStatus" NOT NULL DEFAULT 'QUEUED',
    "config" JSONB NOT NULL,
    "results" JSONB,
    "error" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "finishedAt" TIMESTAMP(3),

    CONSTRAINT "Experiment_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "ComparisonRun_smartColumnVersionId_modelProvider_modelIdent_key" ON "ComparisonRun"("smartColumnVersionId", "modelProvider", "modelIdentifier");

-- CreateIndex
CREATE INDEX "ComparisonPrediction_comparisonRunId_status_idx" ON "ComparisonPrediction"("comparisonRunId", "status");

-- CreateIndex
CREATE UNIQUE INDEX "ComparisonPrediction_comparisonRunId_datasetRowId_key" ON "ComparisonPrediction"("comparisonRunId", "datasetRowId");

-- CreateIndex
CREATE INDEX "RowEmbedding_datasetId_key_idx" ON "RowEmbedding"("datasetId", "key");

-- CreateIndex
CREATE UNIQUE INDEX "RowEmbedding_datasetRowId_key_key" ON "RowEmbedding"("datasetRowId", "key");

-- CreateIndex
CREATE INDEX "ReviewPlan_smartColumnId_createdAt_idx" ON "ReviewPlan"("smartColumnId", "createdAt");

-- CreateIndex
CREATE INDEX "Experiment_workspaceId_createdAt_idx" ON "Experiment"("workspaceId", "createdAt");

-- CreateIndex
CREATE INDEX "Experiment_smartColumnId_idx" ON "Experiment"("smartColumnId");

-- AddForeignKey
ALTER TABLE "Job" ADD CONSTRAINT "Job_comparisonRunId_fkey" FOREIGN KEY ("comparisonRunId") REFERENCES "ComparisonRun"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Job" ADD CONSTRAINT "Job_experimentId_fkey" FOREIGN KEY ("experimentId") REFERENCES "Experiment"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ComparisonRun" ADD CONSTRAINT "ComparisonRun_smartColumnVersionId_fkey" FOREIGN KEY ("smartColumnVersionId") REFERENCES "SmartColumnVersion"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ComparisonPrediction" ADD CONSTRAINT "ComparisonPrediction_comparisonRunId_fkey" FOREIGN KEY ("comparisonRunId") REFERENCES "ComparisonRun"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ComparisonPrediction" ADD CONSTRAINT "ComparisonPrediction_datasetRowId_fkey" FOREIGN KEY ("datasetRowId") REFERENCES "DatasetRow"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "RowEmbedding" ADD CONSTRAINT "RowEmbedding_datasetId_fkey" FOREIGN KEY ("datasetId") REFERENCES "Dataset"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "RowEmbedding" ADD CONSTRAINT "RowEmbedding_datasetRowId_fkey" FOREIGN KEY ("datasetRowId") REFERENCES "DatasetRow"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ReviewPlan" ADD CONSTRAINT "ReviewPlan_smartColumnId_fkey" FOREIGN KEY ("smartColumnId") REFERENCES "SmartColumn"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Experiment" ADD CONSTRAINT "Experiment_workspaceId_fkey" FOREIGN KEY ("workspaceId") REFERENCES "Workspace"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Experiment" ADD CONSTRAINT "Experiment_smartColumnId_fkey" FOREIGN KEY ("smartColumnId") REFERENCES "SmartColumn"("id") ON DELETE CASCADE ON UPDATE CASCADE;
