# Budgeted review and the Evaluation Lab

IntelligiXL treats review as a budget problem. A model has labeled N records and a person can check B ≪ N of them: which B? This page defines exactly what the app and the research CLI compute, so a paper can cite it and a reader can check the code against it. Everything here lives in [`src/lib/review-selection/`](../src/lib/review-selection/), is pure TypeScript, and is unit-tested (`pnpm test`).

## The setting

Each record *i* has an annotation ŷᵢ from the **primary** annotator, that annotator's distribution *p*ᵢ over the K labels, and optionally distributions *q*ᵢ⁽¹⁾…*q*ᵢ⁽ᴹ⁻¹⁾ from **peer** annotators that answered the same question on the same row (comparison runs). A strategy picks a set S, |S| ≤ B, without seeing gold labels.

In simulated review the gold label plays a perfect reviewer: every selected record whose annotation is wrong is corrected, and every other record keeps its machine label. That isolates selection quality from reviewer error. This is an offline oracle simulation, not a human study.

This is not active learning. Nothing is retrained. The target is the number of annotation errors corrected under budget B, not the future accuracy of a model.

## Signals

All signals are in [0, 1], and higher means more likely wrong. Logs are base 2.

| Signal | Definition |
|---|---|
| Least confidence | 1 − p(ŷ). For Choice columns this equals 1 − max p. For Rating columns ŷ is the level nearest the expected score, which need not be the mode. |
| Margin | 1 − (p₍₁₎ − p₍₂₎) |
| Entropy | H(p) / log₂ K |
| IntelligiXL confidence | c = (K·p_max − 1)/(K − 1). Ranked ascending. For a fixed K this is an affine map of p_max, so **it produces exactly the same ranking as least confidence within a column**. Report it as identical, not as a separate baseline. |
| Label dissent | Share of peers whose argmax ≠ ŷ |
| JSD | Generalized Jensen–Shannon divergence over all M distributions: [H(p̄) − (1/M)Σ H(pₘ)] / log₂ min(M, K). Equals the ordinary JSD for M = 2. |
| Committee risk | 1 − p̄(ŷ), where p̄ = (1/M)Σₘ pₘ is the equal-weight mixture of every annotator's distribution. This is the committee's probability that the annotation is wrong. With no peers it reduces exactly to least confidence. |

## Strategies

| id | Strategy | Nested* | Notes |
|---|---|---|---|
| `random` | Random | ✓ | Seeded |
| `least-confidence` | Least confidence | ✓ | |
| `margin` | Smallest margin | ✓ | |
| `entropy` | Highest entropy | ✓ | |
| `confidence` | IntelligiXL confidence | ✓ | Rank-equivalent to least confidence |
| `label-disagreement` | Label disagreement | ✓ | Ties broken by least confidence |
| `jsd` | Jensen–Shannon disagreement | ✓ | |
| `committee-risk` | Committee risk | ✓ | CARS with neither diversity nor quotas |
| `kcenter` | Diversity only | ✓ | Greedy k-center over embeddings, seeded start |
| `entropy-kcenter` | Uncertainty + diversity | | Top 3B by entropy, then k-center |
| `cars` | **CARS** | | Proposed method, below |
| `cars-s` | CARS-S | | Single-model risk (least confidence) |
| `cars-no-diversity` | CARS − diversity | | |
| `cars-no-quota` | CARS − class quotas | | |
| `cars-fixed-gamma` | CARS − budget adaptation | | Constant γ = 0.25 |
| `cars-blend` | CARS (λ-blend) | | Risk λ·LC + (1 − λ)·JSD, λ = 0.5 |

\*Nested: the selection at budget B is a prefix of the selection at any larger budget. For these strategies one ranking serves every budget. The others are rerun per budget, so their curves need not be monotone.

Ties always break by higher least confidence and then by earlier row, so every deterministic strategy is fully deterministic.

### CARS: Consensus-Aware Review Selection

CARS has three stages that are defined separately and ablated separately:

1. **Error risk.** Eᵢ = 1 − p̄ᵢ(ŷᵢ), the committee risk. It has no tuned weights, and it degrades gracefully: with one annotator it is least confidence (CARS-S).
2. **Class quotas.** The budget is split across predicted classes c in proportion to each class's risk mass Rc = Σ_{ŷᵢ=c} Eᵢ, its expected number of errors. First every class gets `minPerClass` (default 1) reviews, riskiest classes first, while the budget lasts. Then the remainder is split proportionally, capped at class size and water-filled, with largest-remainder rounding. Quotas sum to exactly min(B, N) and are hard limits.
3. **Budget-adaptive diversity.** A greedy pass maximizes

   scoreᵢ = Eᵢ + γ(B) · min(1, d(i, S)/δ̄), with γ(B) = γ_max · B/N (γ_max = 1)

   Here d is the cosine distance of unit sentence embeddings rescaled to [0, 1], d(i, S) is the distance to the nearest already-selected record, and δ̄ is the mean distance of 2,000 fixed-seed random pairs. δ̄ makes γ mean the same thing for any encoder or dataset. At small budgets the selection is almost purely risk-driven, and coverage matters more as the budget grows.

Because d(i, S) can only shrink as S grows, a stale score is always an upper bound. The implementation is therefore an exact lazy greedy. A test checks it against the naive O(B·N) greedy.

Every selected record carries its reasons: which signals were high, which peer disagreed and with what label, and whether only diversity or a quota justified the pick. The Review page shows them.

## Metrics

With E the set of annotation errors and S_B the records reviewed at budget B:

| Metric | Definition |
|---|---|
| ER@B (error recall) | \|S_B ∩ E\| / \|E\| |
| Review precision | \|S_B ∩ E\| / \|S_B\| |
| Post-review accuracy | (N − \|E\| + \|S_B ∩ E\|) / N |
| HPEC | \|S_B\| / \|S_B ∩ E\|: human reviews per error corrected |
| Macro ER@B | Mean over gold classes with errors of per-class ER |
| AUEDC | Trapezoid area under (budget, ER) from the origin over the budget grid, divided by the grid span. It reads as mean ER over the grid. Compare methods on the same grid only. |
| nAUEDC | (AUEDC − AUEDC_random)/(AUEDC_oracle − AUEDC_random), with random ER(b) = b and oracle ER(b) = min(1, b/ε). 0 = random, 1 = perfect. It's comparable across datasets whose error rate ε differs. |
| Error-detection AUROC / AP | Of the strategy's per-record risk score, where one exists. Budget-free. |

Annotation quality per annotator: accuracy, macro-F1, top-label ECE (15 equal-width bins), multi-class Brier Σₖ(pₖ − yₖ)² ∈ [0, 2], and NLL in nats with p floored at 1e-12. Agreement between annotators: raw agreement, Cohen's κ, mean JSD, accuracy when they agree, the share of disagreements where at least one annotator is right, and how often joint errors are the same wrong label.

### Uncertainty

- Stochastic strategies (random, k-center) run over `seeds` seeds (default 5). Their curves are the mean, and the per-budget standard deviation across seeds is reported.
- 95% CIs are percentile bootstraps over records (default 1,000 resamples) with each selection held fixed. For stochastic strategies the statistic is the mean over seeds within each resample.
- Comparisons to the baseline are **paired**: every strategy is scored on the same resamples, and the tables report Δ, its 95% CI and a two-sided bootstrap p-value. The LaTeX export marks a cell † when the Δ CI excludes 0.
- Budgets are fractions of the scored records. The realized count is round(b·N), with a minimum of 1.

## Running studies

### In the app

1. **Import.** Upload a file with a label column, or **Upload dataset → From Hugging Face**. Presets: SST-2, AG News, TREC, DBpedia-14, Banking77 and Emotion. Imports are seeded and stratified. Banking77 takes a label subset for K-cardinality studies.
2. **Annotate.** Create the Smart Column (a preset does it for you, with the reference column set) and generate it.
3. **Evaluate → Setup.** Pick the reference column and map any values that don't match an option. Add comparison models with **Run on all rows**. Compute embeddings.
4. **Evaluate → Review experiments.** Choose the annotator under review, its peers, the strategies, budgets, seeds and resamples. Results are saved, and can be exported as CSV (one row per strategy × budget), JSON (everything), or a booktabs LaTeX table.
5. **Review.** The same strategies build real review queues for real people. Plans are frozen, so the order doesn't change mid-review, and they record the strategy, parameters and models that chose each row.

### Headless: `pnpm research`

```bash
pnpm research research/study.example.json
pnpm research research/study.example.json --only trec,banking77-k10
pnpm research research/study.example.json --analyze-only
```

A study file lists datasets (presets, with `limit`, `seed`, and `k` or `labelSubset`), annotators (`provider`, `model`, optional run `settings`), which annotators take a turn as primary, the encoder, strategies, budgets, seeds and resamples. The runner imports, annotates every row with every model, embeds, and simulates. Each step is idempotent: rerunning pays only for what's missing. It uses the same library code as the app and writes into a workspace named after the study, so every run can also be opened in Evaluate.

Output (`research/results/<study>/`):

| File | Contents |
|---|---|
| `summary.md` | nAUEDC per strategy per run, and mean rank across runs |
| `curves.csv` | Every strategy × budget × run with CIs, Δ vs baseline, AUEDC, AUROC |
| `quality.csv` | Accuracy, macro-F1, ECE, Brier and NLL per annotator per dataset |
| `<dataset>.<model>.json` / `.tex` | Full simulation / LaTeX table per run |
| `<dataset>.rows.csv` | Per-row gold, and each model's label, p(label) and full distribution |
| `<dataset>.quality.json` | Confusion matrices, reliability bins, pairwise agreement |

`research/smoke.json` is a two-minute end-to-end check on local models.

## Things a reviewer will ask about

- **Contamination.** Kev's documented training mix includes Banking77, AG News, TREC, DBpedia-14, SST-5 (the same sentences as SST-2), IMDB, Yelp, BoolQ, MNLI and Amazon reviews. Its scores on those sources can be inflated, and its errors there are unlikely to be typical. The importer warns on each affected preset. Emotion (`dair-ai/emotion`) is not in Kev's documented data. Jev's and Laya's training data are unknown.
- **Peer reliability.** Committee risk weighs every annotator equally. A peer much weaker than the primary adds noise. In early runs, disagreement signals helped most when the peer was the stronger model. Report results for each primary × peer pairing, not only pooled.
- **Laya and many labels.** Laya fits every option into one token window and shortens option text past about 20 options. With far more it can reject the question (HTTP 422). Check coverage on Banking77 before including Laya there.
- **Oracle reviewer.** Human reviewers make mistakes. The simulation deliberately removes that source of variance.

## Code map

| Path | What |
|---|---|
| `src/lib/review-selection/math.ts` | Entropy, KL, JSD, seeded RNG, geometry |
| `src/lib/review-selection/signals.ts` | Per-record signals and reasons |
| `src/lib/review-selection/strategies.ts` | Strategy registry, CARS, quota allocation |
| `src/lib/review-selection/metrics.ts` | Curve metrics, AUEDC, AUROC, quality, κ, bootstrap |
| `src/lib/review-selection/simulate.ts` | Strategy × budget × seed simulation with paired CIs |
| `src/lib/review-selection/load.ts` | Loads a column's annotators, gold and embeddings from the DB |
| `src/lib/evaluation/` | Quality summaries, experiment runner, CSV/LaTeX export |
| `src/lib/embeddings/` | MiniLM (transformers.js, ONNX) and hashed TF-IDF encoders |
| `src/lib/huggingface/` | Hub import and benchmark presets |
| `scripts/research/run.ts` | Headless study runner |
