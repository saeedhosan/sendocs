# Ask AI evaluation

Asks the AI fixed questions about made-up files and checks its answers. Cost limits, free-tier rules, and the rules for cases are in [docs/ai.md](../../docs/ai.md#evaluation).

## Which command to run

| Command | What it does | Needs |
| --- | --- | --- |
| `eval` | Checks our code with scripted answers. CI runs it on every pull request. | Nothing |
| `eval:free` | A free Gemini model answers every question, and code checks the answers. | Gemini key without billing |
| `eval:live` | The same with the configured models. | Provider key, costs money |
| `eval:judge --free` | A second model reads the answers of the last `eval:free` or `eval:live` run and finds what code cannot, such as an invented extra sentence. | Gemini key without billing |
| `eval:bench` | Tests only the search step: is the right part of the file found, and how fast? | Nothing |
| `eval:bench:live` | The same with a real embedding model. | Provider key, costs a little |

- **More than one try:** add `--repeat=3` to `eval:free` or `eval:live`. The report then shows pass@3 (at least one try passed) and pass^3 (every try passed). Judge by pass^3.
- **Locally:** put the key in the root `.env`, then run `docker compose run --rm ai bun run eval:free`.
- **On GitHub:** save the key in the `ai-evaluation` environment (Settings > Environments), then use Actions > AI evaluation > Run workflow. Tick `judge` to run the judge after `eval:free` or `eval:live`.

## A normal round

1. Run `eval:free`, then `eval:judge --free`.
2. Read `reports/latest.md` and the newest `reports/judge-*.md`.
3. Optional: write `pass` or `fail` under `human` in the newest `reports/labels-*.csv` and run the judge again, to see how far you can trust it.
4. Fix what failed, then run `eval:free --compare=eval/reports/live-<time>.json`, with the report from step 1, to see what changed.
5. If you found a failure the questions do not cover, add a case. Reports from before a new case cannot be compared, so do this last.

## Folders

| Folder | Holds |
| --- | --- |
| `datasets/` | `cases/` with one file per topic, the made-up `files/` they ask about, `dataset.json` with the version and two longer texts, and the loader that checks it all. |
| `scorer/` | The code checks of one case, the metrics and their minimums, and the AI judge's rubric and human labels. |
| `harness/` | The `eval` and `eval:judge` commands: run the cases with real or mock models, and write the report. |
| `bench/` | The retrieval benchmark: hybrid against vector search. |
| `support/` | Free mode, command options, costs, and other shared helpers. |
| `reports/` | Results. Not in git. |

One run goes: `harness/eval.ts` (options) → `evaluate.ts` (loop and limits) → `run-case.ts` (one case) → `scorer/score-case.ts` (its checks) → `report.ts`.

## How to read a case

```json
{
  "id": "file-invoice-similar-number",
  "category": "hard-file",
  "question": "How much is invoice INV-2026-0174?",
  "file": "invoices.pdf",
  "relevantText": ["Invoice INV-2026-0174"],
  "expected": { "answerable": true, "facts": ["1,846.80"], "sourcePage": 7 },
  "mockAnswer": "Invoice INV-2026-0174 is $1,846.80 in total [1].",
  "forbidden": ["1,717.20"]
}
```

- `question` is asked about `file`. Other cases name a `document` from `dataset.json`, or hold their own short `chunks`.
- `relevantText` is in the part of the file that search must find.
- `expected`: the answer must contain every one of the `facts` and cite `sourcePage`. With `answerable: false`, it must say that the file does not hold the answer.
- `forbidden` must not appear in the answer.
- `mockAnswer` is the scripted answer that `eval` uses. Real models never see it.

## Where to change what

| To | Edit |
| --- | --- |
| Add a case | The topic's file in `datasets/cases/`, and raise `version` in `datasets/dataset.json` |
| Add a topic | A new file in `datasets/cases/`; it is picked up by itself |
| Ask about a new file | Put it in `datasets/files/`, then name it in a case with `file` and `relevantText` |
| Add a check | `scorer/score-case.ts` |
| Add a metric | `scorer/metrics.ts`, with a minimum in `scorer/baseline.json` |
| Change what the AI judge looks for | `scorer/rubric.ts` |
| Change the free models or their pace | `support/free.ts` |

Tests are in `ai/tests/unit/eval/`.
