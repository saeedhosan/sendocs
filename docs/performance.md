# Performance

## Overview

Sendocs is load-tested across four application workloads: the public landing page, authentication, the client portal, and the owner portal.

This report summarizes representative 30-minute load tests at 500, 1,000, 2,000, and 3,000 virtual users. It focuses on throughput, p95 latency, and failure rate.

## Test Environment

- **Runner:** GitHub-hosted Ubuntu runner
- **Resources:** 4 vCPUs and approximately 15.5 GiB RAM
- **Duration:** 30 minutes per representative run
- **Load levels:** 500, 1,000, 2,000, and 3,000 virtual users

The 500- and 1,000-VU runs used AMD EPYC 7763 runners. The 2,000- and 3,000-VU runs used AMD EPYC 9V45 runners. The CPU model therefore differs between the 1,000- and 2,000-VU groups, so comparisons across that boundary are not hardware-controlled.

## Workloads

| Workload | Coverage |
| --- | --- |
| Landing | Public landing route |
| Authentication | Two authentication routes |
| Client portal | Two client portal routes |
| Owner portal | Two owner portal routes |

## Performance Results

Each table reports the representative 30-minute run at each load level. The target VU count links to its GitHub Actions workflow.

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

- The landing workload recorded the highest throughput across all tested load levels.
- p95 latency increased with concurrency across all four workloads.
- Authentication and portal workloads showed substantially higher p95 latency under heavier load.
- Throughput did not increase proportionally with virtual-user count. Authentication throughput also varied between the 2,000- and 3,000-VU runs.
- All four workloads recorded a 0.00% failure rate in these selected 30-minute runs.

## Limitations

- The runner CPU model differs between the 500/1,000-VU and 2,000/3,000-VU groups.
- GitHub-hosted runner hardware is not a fixed, dedicated benchmark environment.
- Results cover only the routes and workload mix described above. They should not be interpreted as a universal capacity limit or a guarantee of production performance.
- These representative results do not include shorter experimental runs.

## Benchmark Workflow Runs

All benchmark workflow runs documented in the original reports are listed below, including short experiments and earlier runs. Duplicate references to the same workflow run are listed once.

| Target VUs | Duration | Run date (UTC) | Workflow |
|---:|---:|---|---|
| 3k | 10 minutes | 2026-11-28 06:31:35 | [View run](https://github.com/saeedhosan/sendocs/actions/runs/46116810358) |
| 3k | 30 minutes | 2026-11-28 06:31:19 | [View run](https://github.com/saeedhosan/sendocs/actions/runs/46116819350) |
| 3k | 60 seconds | 2026-11-28 06:30:41 | [View run](https://github.com/saeedhosan/sendocs/actions/runs/46116796011) |
| 3k | 30 seconds | 2026-11-28 06:30:30 | [View run](https://github.com/saeedhosan/sendocs/actions/runs/46116779877) |
| 3k | 30 minutes | 2026-11-26 12:54:25 | [View run](https://github.com/saeedhosan/sendocs/actions/runs/45823691334) |
| 3k | 30 minutes | 2026-11-26 12:54:07 | [View run](https://github.com/saeedhosan/sendocs/actions/runs/45823622174) |
| 3k | 30 minutes | 2026-11-26 12:53:41 | [View run](https://github.com/saeedhosan/sendocs/actions/runs/45823585969) |
| 3k | 30 minutes | 2026-11-26 12:49:31 | [View run](https://github.com/saeedhosan/sendocs/actions/runs/45822914699) |
| 3k | 30 minutes | 2026-11-26 09:07:14 | [View run](https://github.com/saeedhosan/sendocs/actions/runs/45788653096) |
| 3k | 30 minutes | 2026-11-26 09:06:20 | [View run](https://github.com/saeedhosan/sendocs/actions/runs/45788615638) |
| 3k | 30 minutes | 2026-11-26 08:13:10 | [View run](https://github.com/saeedhosan/sendocs/actions/runs/45781019074) |
| 3k | 30 minutes | 2026-11-24 07:44:58 | [View run](https://github.com/saeedhosan/sendocs/actions/runs/45350078564) |
| 3k | 10 minutes | 2026-11-24 07:44:50 | [View run](https://github.com/saeedhosan/sendocs/actions/runs/45350056316) |
| 3k | 60 seconds | 2026-11-24 07:43:48 | [View run](https://github.com/saeedhosan/sendocs/actions/runs/45350008495) |
| 3k | 30 seconds | 2026-11-24 07:43:20 | [View run](https://github.com/saeedhosan/sendocs/actions/runs/45349960068) |
| 2k | 10 minutes | 2026-11-23 19:13:40 | [View run](https://github.com/saeedhosan/sendocs/actions/runs/45246274455) |
| 2k | 60 seconds | 2026-11-23 19:13:30 | [View run](https://github.com/saeedhosan/sendocs/actions/runs/45246248597) |
| 2k | 30 minutes | 2026-11-23 19:13:24 | [View run](https://github.com/saeedhosan/sendocs/actions/runs/45246296425) |
| 2k | 30 seconds | 2026-11-23 19:12:47 | [View run](https://github.com/saeedhosan/sendocs/actions/runs/45246200872) |
| 1k | 30 minutes | 2026-11-23 18:20:25 | [View run](https://github.com/saeedhosan/sendocs/actions/runs/45236907950) |
| 1k | 10 minutes | 2026-11-23 18:19:41 | [View run](https://github.com/saeedhosan/sendocs/actions/runs/45236863619) |
| 1k | 60 seconds | 2026-11-23 18:19:33 | [View run](https://github.com/saeedhosan/sendocs/actions/runs/45236786676) |
| 1k | 30 seconds | 2026-11-23 18:19:20 | [View run](https://github.com/saeedhosan/sendocs/actions/runs/45236711870) |
| 500 | 30 minutes | 2026-11-23 17:20:05 | [View run](https://github.com/saeedhosan/sendocs/actions/runs/45226081903) |
| 500 | 10 minutes | 2026-11-23 17:19:20 | [View run](https://github.com/saeedhosan/sendocs/actions/runs/45226022175) |
| 500 | 60 seconds | 2026-11-23 17:18:43 | [View run](https://github.com/saeedhosan/sendocs/actions/runs/45225953131) |
| 500 | 30 seconds | 2026-11-23 17:18:17 | [View run](https://github.com/saeedhosan/sendocs/actions/runs/45225879606) |
| 2k | 60 seconds | 2026-11-22 19:14:38 | [View run](https://github.com/saeedhosan/sendocs/actions/runs/45059402388) |
| 2k | 30 minutes | 2026-11-22 19:12:39 | [View run](https://github.com/saeedhosan/sendocs/actions/runs/45059197061) |
| 1500 | 60 seconds | 2026-11-22 18:28:04 | [View run](https://github.com/saeedhosan/sendocs/actions/runs/45055012580) |
| 1500 | 60 seconds | 2026-11-22 18:01:59 | [View run](https://github.com/saeedhosan/sendocs/actions/runs/45052519556) |
| 1500 | 60 seconds | 2026-11-22 17:46:05 | [View run](https://github.com/saeedhosan/sendocs/actions/runs/45051031204) |
| 1500 | 60 seconds | 2026-11-22 16:48:39 | [View run](https://github.com/saeedhosan/sendocs/actions/runs/45045679262) |
| 1500 | 60 seconds | 2026-11-22 15:38:57 | [View run](https://github.com/saeedhosan/sendocs/actions/runs/45039271327) |
| 1500 | 60 seconds | 2026-11-22 13:20:38 | [View run](https://github.com/saeedhosan/sendocs/actions/runs/45026754549) |
| 1500 | 60 seconds | 2026-11-22 10:13:47 | [View run](https://github.com/saeedhosan/sendocs/actions/runs/45011195748) |
| 1500 | 60 seconds | 2026-11-21 14:58:34 | [View run](https://github.com/saeedhosan/sendocs/actions/runs/44916430365) |
| 1500 | 60 seconds | 2026-11-20 16:52:43 | [View run](https://github.com/saeedhosan/sendocs/actions/runs/44777236868) |
| 1 | 30 seconds | 2026-11-20 16:36:53 | [View run](https://github.com/saeedhosan/sendocs/actions/runs/44774505290) |
| 1500 | 60 seconds | 2026-11-20 12:50:39 | [View run](https://github.com/saeedhosan/sendocs/actions/runs/44738682433) |
| 1k | 60 seconds | 2026-11-18 06:51:21 | [View run](https://github.com/saeedhosan/sendocs/actions/runs/44253988941) |
| 500 | 60 seconds | 2026-11-18 04:42:31 | [View run](https://github.com/saeedhosan/sendocs/actions/runs/44245054363) |
