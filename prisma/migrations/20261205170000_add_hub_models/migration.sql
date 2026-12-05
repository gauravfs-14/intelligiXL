-- CreateTable
CREATE TABLE "HubModel" (
    "id" TEXT NOT NULL,
    "repoId" TEXT NOT NULL,
    "runtime" TEXT NOT NULL,
    "baseUrl" TEXT,
    "apiKey" TEXT,
    "family" TEXT,
    "pipelineTag" TEXT,
    "tags" TEXT[],
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "HubModel_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "HubModel_repoId_key" ON "HubModel"("repoId");
