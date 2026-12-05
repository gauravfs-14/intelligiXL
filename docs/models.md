# Models

IntelligiXL runs every Smart Column through a **System One** decision model: the model gets the row's source columns plus a typed question and returns a label, a probability for every option, and a confidence score. It never generates free text.

Three providers are supported. All speak the same wire protocol (`POST /v1/systemone`), so the app uses the TypeSafe SDK for each.

| Provider | Hosting | Configure with | Notes |
|---|---|---|---|
| **Jev** (TypeSafe) | Hosted at `api.typesafe.ai` | `TYPESAFE_API_KEY` | Default. Per-token pricing. |
| **Laya** | Self-hosted `laya-serve` | `LAYA_BASE_URL`, optional `LAYA_API_KEY` | Open weights, runs on CPU or GPU. |
| **Kev** | Self-hosted `kev.serve` | `KEV_0_8B_BASE_URL`, `KEV_4B_BASE_URL`, `KEV_9B_BASE_URL`, `KEV_27B_BASE_URL`, optional `KEV_API_KEY` | Open weights, 0.8B–27B. One server per size. |

You can set both on the **Settings** page or as environment variables. See [configuration.md](configuration.md).

You can also add any other System One model from the Hugging Face Hub, such as a Laya fine-tune. See [Hugging Face models](#hugging-face-models).

## Model IDs

Each Smart Column version stores `modelProvider` and `modelIdentifier`.

| Provider | `modelIdentifier` | Sent to the server as | Use |
|---|---|---|---|
| `typesafe` | `jev-latest` | `jev-latest` | Latest stable Jev. Default. |
| `typesafe` | `jev-preview` | `jev-preview` | Newest build, including previews. |
| `typesafe` | `jev-1.13.0` | `jev-1.13.0` | Pinned version. Use this when you need results that don't change between runs over time. |
| `laya` | `laya-auto` | `convaiinnovations/laya` | Laya's router picks English or multilingual per row. |
| `laya` | `laya-english` | `english` | ModernBERT-large, 421M params, 512-token context. |
| `laya` | `laya-multilingual` | `multilingual` | mmBERT-base, 322M params, 100+ languages. |
| `laya` | `laya-typed-decisions` | `typed-decisions` | Fine-tuned for triage/routing/moderation. |
| `kev` | `kev-0.8b` | `kev-latest` at `KEV_0_8B_BASE_URL` | Qwen3.5-0.8B base. Runs on any Apple Silicon Mac. |
| `kev` | `kev-4b` | `kev-latest` at `KEV_4B_BASE_URL` | Qwen3.5-4B base. 32 GB Mac, L40S or H100. |
| `kev` | `kev-9b` | `kev-latest` at `KEV_9B_BASE_URL` | Qwen3.5-9B base. Same hardware class as 4B. |
| `kev` | `kev-27b` | `kev-latest` at `KEV_27B_BASE_URL` | Qwen3.8-27B. Needs an 80 GB GPU. |

Models added from Hugging Face use provider `huggingface` and their Hub repo id as `modelIdentifier`, e.g. `2nugu/laya-ko`.

The catalog lives in [`src/lib/decision-models/catalog.ts`](../src/lib/decision-models/catalog.ts). `GET /api/models` returns it with an `available` flag per model, which the builder uses to enable or disable choices.

## Question types

| Smart Column type | Sent as | Result |
|---|---|---|
| Yes / No | `choice` with options `yes`, `no` | label + probability per option |
| Category | `choice` with your options (2–255) | label + probability per option |
| Rating | `score` with ordered levels (2–10) | nearest level, expected score, probability per level |

Option and level descriptions are sent as criteria. They are optional, but they improve accuracy.

## Confidence and review thresholds

- Confidence is a measure of how concentrated the probability distribution is: `(n · p_max − 1) / (n − 1)`, clamped to [0, 1]. This is TypeSafe's definition.
- Laya reports its own confidence differently (1 − normalized entropy), and Kev's Score confidence is 1 − E|level − mode|/D. IntelligiXL ignores both and recomputes confidence from the probabilities using the formula above, so a threshold means the same thing on every provider.
- Budgeted review strategies (Review page, Evaluate page) use the full distributions, not just this number. See [research.md](research.md).
- Each Smart Column has a **review threshold**, 80% by default. Predictions below it are flagged in the grid, counted on the dashboard, and shown first in the Review queue. You can set the review mode to "Just record it" to turn flagging off.

Concentration is not the probability that an answer is correct. IntelligiXL has
not established calibration for your dataset, prompt, or provider. Confident
errors can escape threshold-based review. Measure accuracy and calibration on
representative labeled data before choosing a cutoff. Matching the confidence
formula across providers does not establish equal empirical error rates.

## Run settings

These are set per Smart Column in the builder's **Model & tuning** step, and stored on the version (`SmartColumnVersion.settings`).

| Setting | Default | Range | Effect |
|---|---|---|---|
| `confidenceThreshold` | 0.80 | 0.50–0.99 | Review cutoff (see above). |
| `lowConfidenceAction` | `flag` | `flag`, `none` | Whether low-confidence rows are flagged. |
| `concurrency` | 6 | 1–16 | Parallel requests during a full run. |
| `timeoutMs` | 10000 | 2000–60000 | Per-attempt request timeout. |
| `maxRetries` | 2 | 0–5 | Retries on timeouts, 429s and 5xx errors. |

When you edit a Smart Column, it keeps its model and settings unless you change them. Every edit creates a new version, so each past prediction stays tied to the exact configuration that produced it.

## Running Laya

Laya is optional. Pick one:

```bash
make laya                                   # Docker, CPU, serves on :8000
```

```bash
pip install "laya[serve]"                   # Python 3.10+
LAYA_PORT=8000 laya-serve
```

Then set the server URL to `http://localhost:8000` on the Settings page. With `make docker-up`, the app reaches the Laya container at `http://laya:8000`.

Behavior worth knowing:

- Checkpoints download from Hugging Face the first time each one is used. That's roughly 1–2 GB each and can take a minute or more on CPU, so raise the timeout under Advanced for the first run.
- `laya-serve` handles one request at a time. Raising concurrency above 1 queues requests on the server instead of speeding things up.
- Laya fits every option into one fixed token window. Past roughly 20 options with descriptions, it shortens the option text. The builder shows a warning in that case. With far more options, rows fail with a 422 error.
- Every Rating level needs a description. IntelligiXL always sends the level text, so this never fails.

## Running Kev

Kev ([github.com/jaredpalmer/kev](https://github.com/jaredpalmer/kev)) is optional. `kev.serve` holds exactly one checkpoint and ignores the request's `model` field, so each size runs as its own server:

```bash
make kev                         # Kev-0.8B on :8009 (MLX on Apple Silicon, CUDA/ROCm on a GPU)
KEV_SIZE=4b make kev             # Kev-4B on :8010
```

`scripts/kev.sh` clones Kev into `.data/kev`, runs `uv sync --extra serve`, and starts the server. It needs [uv](https://docs.astral.sh/uv/). The first start downloads the base model and adapter (about 1.7 GB for 0.8B). Then set the matching URL on the Settings page, e.g. Kev-0.8B → `http://localhost:8009`.

The Settings page checks each URL's `GET /v1/models` and flags a server that is serving a different checkpoint than its slot says. Kev's training data overlaps several common benchmarks: see [research.md](research.md#things-a-reviewer-will-ask-about).

## Hugging Face models

Click **Add from Hugging Face** in the builder's **Model & tuning** step, or on the Settings page, to search the Hub and add a model. Once added, a model shows up in the model picker and on **Evaluate → Add a model to compare** like any built-in one.

**Only System One models can be added.** The search lists only repos tagged [`system-one`](https://huggingface.co/models?other=system-one), and the server checks the tag again when a model is added, so pasting the id of any other repo is refused. The Kev repos (`jaredpalmer/kev-*`) aren't tagged `system-one`, so they stay on the built-in Kev entries above.

Each model is served one of two ways:

| Repo | Runs on | What you need |
|---|---|---|
| A Laya checkpoint: tag `laya` with `model.safetensors` and `rl_agent_config.json` at the root, e.g. `TextCortex/laya-cybersec` | Your laya-serve | Laya's server URL set (see [Running Laya](#running-laya)), and the repo registered on laya-serve |
| Any other System One repo, including GGUF and ONNX conversions of Laya, d1, drex and others | Its own server that speaks `POST /v1/systemone` | That server's URL, and its API key if it needs one |

laya-serve only serves the checkpoints it ships with plus the ones its operator registers in `LAYA_EXTRA_MODELS`. A raw third-party repo id in a request is refused. IntelligiXL sends each Laya fine-tune under a fixed name derived from its repo id, and the add dialog and the Settings page show the entry to register:

```bash
LAYA_EXTRA_MODELS='{"textcortex--laya-cybersec": "TextCortex/laya-cybersec"}' laya-serve
```

List several repos in the same JSON object. With `make docker-up`, set `LAYA_EXTRA_MODELS` in `.env` and the compose `laya` service passes it through. The Settings page checks each one against laya-serve and says when it isn't registered yet. The checkpoint downloads from Hugging Face on its first request.

For Kev-style checkpoints, the server is `python -m kev.serve --run <repo id>`. Other families describe their server on the model card. The Settings page shows whether each server is reachable.

A model can't be removed while it's the model of a Smart Column. Switch the column to another model first. Predictions it already made keep its repo id.

Set `HF_TOKEN` to raise the Hub's anonymous rate limit, or to add gated and private repos your account can read.

## Comparing models

On **Evaluate → Setup**, **Add a model to compare… → Run on all rows** answers the column's active version with another model and stores the result as a comparison run, alongside the column's own predictions and never replacing them. Comparison runs feed model-disagreement review strategies, per-model quality metrics and agreement statistics. A run resumes where it stopped, and retries only the rows that failed.
