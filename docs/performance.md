# Performance

## Overview

Sendocs is load-tested across four application workloads: the public landing page, authentication, the client portal, and the owner portal.

This page presents the representative results from the longer, 30-minute runs. Shorter experiments and historical runs are retained in the [detailed benchmark reports](#detailed-reports).

## Test Environment

- **Runner:** GitHub-hosted Ubuntu runner
- **Resources:** 4 vCPUs and approximately 15.5 GiB RAM
- **Duration:** 30 minutes for each representative run
- **Load levels:** 500, 1,000, 2,000, and 3,000 virtual users

The 500- and 1,000-VU runs used AMD EPYC 7763 runners. The 2,000- and 3,000-VU runs used AMD EPYC 9V45 runners. Since the CPU model changes between the 1,000- and 2,000-VU runs, comparisons across that boundary are not hardware-controlled.

## Workloads

| Workload | Coverage |
| --- | --- |
| Landing | Public landing route |
| Authentication | Two authentication routes |
| Client portal | Two client portal routes |
| Owner portal | Two owner portal routes |

## Performance Results

The tables below use one 30-minute run per load level. Each target links to its corresponding GitHub Actions run. Metrics are reported separately for each workload.

### Landing

| Target VUs | Throughput (RPS) | p95 Latency | Failure Rate |
| ---: | ---: | ---: | ---: |
| [500](https://github.com/saeedhosan/sendocs/actions/runs/45226081903) | 27,187.96 | 23.44 ms | 0.00% |
| [1,000](https://github.com/saeedhosan/sendocs/actions/runs/45236907950) | 14,268.05 | 76.18 ms | 0.00% |
| [2,000](https://github.com/saeedhosan/sendocs/actions/runs/45246296425) | 13,683.86 | 153.16 ms | 0.00% |
| [3,000](https://github.com/saeedhosan/sendocs/actions/runs/46116819350) | 13,396.87 | 235.00 ms | 0.00% |

### Authentication

| Target VUs | Throughput (RPS) | p95 Latency | Failure Rate |
| ---: | ---: | ---: | ---: |
| [500](https://github.com/saeedhosan/sendocs/actions/runs/45226081903) | 827.80 | 204.82 ms | 0.00% |
| [1,000](https://github.com/saeedhosan/sendocs/actions/runs/45236907950) | 975.29 | 758.59 ms | 0.00% |
| [2,000](https://github.com/saeedhosan/sendocs/actions/runs/45246296425) | 509.42 | 4,630.31 ms | 0.00% |
| [3,000](https://github.com/saeedhosan/sendocs/actions/runs/46116819350) | 952.13 | 3,640.88 ms | 0.00% |

### Client Portal

| Target VUs | Throughput (RPS) | p95 Latency | Failure Rate |
| ---: | ---: | ---: | ---: |
| [500](https://github.com/saeedhosan/sendocs/actions/runs/45226081903) | 489.84 | 80.59 ms | 0.00% |
| [1,000](https://github.com/saeedhosan/sendocs/actions/runs/45236907950) | 560.46 | 1,134.49 ms | 0.00% |
| [2,000](https://github.com/saeedhosan/sendocs/actions/runs/45246296425) | 940.00 | 1,439.84 ms | 0.00% |
| [3,000](https://github.com/saeedhosan/sendocs/actions/runs/46116819350) | 928.82 | 2,955.77 ms | 0.00% |

### Owner Portal

| Target VUs | Throughput (RPS) | p95 Latency | Failure Rate |
| ---: | ---: | ---: | ---: |
| [500](https://github.com/saeedhosan/sendocs/actions/runs/45226081903) | 446.54 | 881.30 ms | 0.00% |
| [1,000](https://github.com/saeedhosan/sendocs/actions/runs/45236907950) | 462.35 | 2,215.85 ms | 0.00% |
| [2,000](https://github.com/saeedhosan/sendocs/actions/runs/45246296425) | 862.43 | 2,401.90 ms | 0.00% |
| [3,000](https://github.com/saeedhosan/sendocs/actions/runs/46116819350) | 856.43 | 3,967.21 ms | 0.00% |

## Observations

- The landing workload sustained the highest throughput across the tested load levels, while its p95 latency increased as concurrency increased.
- Authentication and portal workloads showed substantially higher p95 latency at heavier load.
- Throughput did not increase proportionally with virtual-user count. The authentication workload also varied between the 2,000- and 3,000-VU runs.
- The selected 30-minute runs recorded a 0.00% failure rate for all four workloads. This does not mean every experiment passed; some shorter and historical runs recorded failures and are retained in the detailed reports.

These are measurements from the stated GitHub-hosted runner configurations, not a claim of production capacity or a guarantee of equivalent results on different hardware.

## Limitations

- The runner CPU model differs between the 500/1,000-VU and 2,000/3,000-VU groups.
- GitHub-hosted runner hardware is not a fixed, dedicated benchmark environment.
- The results represent the tested routes and workload mix only; they should not be interpreted as a universal capacity limit.
- Shorter runs are useful for experimentation but are not directly comparable to the 30-minute representative runs.

## Detailed Reports

The repository retains the individual runs and experiments, including shorter durations and historical results:

- [Benchmark run index](benchmark.md)
- [500 virtual users](performance/vus-500.md)
- [1,000 virtual users](performance/vus-1k.md)
- [2,000 virtual users](performance/vus-2k.md)
- [3,000 virtual users](performance/vus-3k.md)
- [Mixed-load experiments](performance/mix-metrics.md)
