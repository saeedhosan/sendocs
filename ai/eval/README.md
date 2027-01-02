# Ask AI evaluation

How each command works, what it costs, and the rules for cases: [docs/ai.md](../../docs/ai.md#evaluation).

| Folder | Holds |
| --- | --- |
| `datasets/` | `cases.json`, the made-up `files/` it asks about, and the loader that checks both. |
| `scorer/` | The code checks of one case, the metrics and their minimums, and the AI judge's rubric and human labels. |
| `harness/` | The `eval` and `eval:judge` commands: run the cases with real or mock models, and write the report. |
| `bench/` | The retrieval benchmark: hybrid against vector search. |
| `support/` | Free mode, command options, costs, and other shared helpers. |
| `reports/` | Results. Not in git. |

One run goes: `harness/eval.ts` (options) → `evaluate.ts` (loop and limits) → `run-case.ts` (one case) → `scorer/score-case.ts` (its checks) → `report.ts`.

## Where to change what

| To | Edit |
| --- | --- |
| Add a case | `datasets/cases.json`, and raise its `version` |
| Ask about a new file | Put it in `datasets/files/`, then name it in a case with `file` and `relevantText` |
| Add a check | `scorer/score-case.ts` |
| Add a metric | `scorer/metrics.ts`, with a minimum in `scorer/baseline.json` |
| Change what the AI judge looks for | `scorer/rubric.ts` |
| Change the free models or their pace | `support/free.ts` |

Tests are in `ai/tests/unit/eval/`.
