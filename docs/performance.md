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

## Thresholds

The K6 Load workflow fails when a workload crosses a limit. The latency limits are about 1.5 times the 3,000-VU baseline above, and apply to runs of up to 3,000 virtual users.

| Workload | p95 latency | Failed requests | Successful checks |
| --- | ---: | ---: | ---: |
| Landing | 400 ms | under 1% | over 99% |
| Authentication | 5,500 ms | under 1% | over 99% |
| Client portal | 4,500 ms | under 1% | over 99% |
| Owner portal | 6,000 ms | under 1% | over 99% |

The load test is started by hand. It does not run on pull requests: a short run on a shared runner varies too much to show a real slowdown, as the different CPUs in the results above show. The Build workflow checks on `main` that the production images start and serve a full user journey.

After a deploy, `deploy.yml`, `stage.yml`, and `cloud.yml` call the health check of each service they deploy, and fail when one does not answer.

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

## Runs Preserved in the Original Benchmark Reports

These runs have recorded VU and duration metadata in the archived benchmark reports.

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


## Complete K6 Workflow History

The table below links every K6 Load Test execution currently retained in the repository's GitHub Actions history (108 runs). It includes experimental and pull-request runs, not only runs with benchmark results recorded in the archived reports. Four run numbers (82–85) are absent from the retained history.

| Run | Started (UTC) | Trigger | Branch | Workflow |
|---:|---|---|---|---|
| 112 | 2026-11-28 06:29:18 | workflow_dispatch | `main` | [View run](https://github.com/saeedhosan/sendocs/actions/runs/46116819350) |
| 111 | 2026-11-28 06:29:11 | workflow_dispatch | `main` | [View run](https://github.com/saeedhosan/sendocs/actions/runs/46116810358) |
| 110 | 2026-11-28 06:28:59 | workflow_dispatch | `main` | [View run](https://github.com/saeedhosan/sendocs/actions/runs/46116796011) |
| 109 | 2026-11-28 06:28:45 | workflow_dispatch | `main` | [View run](https://github.com/saeedhosan/sendocs/actions/runs/46116779877) |
| 108 | 2026-11-26 12:52:16 | pull_request | `perf/sharedarray-k6-accounts` | [View run](https://github.com/saeedhosan/sendocs/actions/runs/45823691334) |
| 107 | 2026-11-26 12:51:48 | pull_request | `perf/sharedarray-k6-accounts` | [View run](https://github.com/saeedhosan/sendocs/actions/runs/45823622174) |
| 106 | 2026-11-26 12:51:34 | pull_request | `perf/sharedarray-k6-accounts` | [View run](https://github.com/saeedhosan/sendocs/actions/runs/45823585969) |
| 105 | 2026-11-26 12:47:13 | pull_request | `perf/sharedarray-k6-accounts` | [View run](https://github.com/saeedhosan/sendocs/actions/runs/45822914699) |
| 104 | 2026-11-26 09:04:49 | pull_request | `perf/sharedarray-k6-accounts` | [View run](https://github.com/saeedhosan/sendocs/actions/runs/45788653096) |
| 103 | 2026-11-26 09:04:34 | pull_request | `perf/sharedarray-k6-accounts` | [View run](https://github.com/saeedhosan/sendocs/actions/runs/45788615638) |
| 102 | 2026-11-26 08:11:03 | pull_request | `perf/sharedarray-k6-accounts` | [View run](https://github.com/saeedhosan/sendocs/actions/runs/45781019074) |
| 101 | 2026-11-24 07:42:34 | workflow_dispatch | `main` | [View run](https://github.com/saeedhosan/sendocs/actions/runs/45350078564) |
| 100 | 2026-11-24 07:42:24 | workflow_dispatch | `main` | [View run](https://github.com/saeedhosan/sendocs/actions/runs/45350056316) |
| 99 | 2026-11-24 07:42:01 | workflow_dispatch | `main` | [View run](https://github.com/saeedhosan/sendocs/actions/runs/45350008495) |
| 98 | 2026-11-24 07:41:39 | workflow_dispatch | `main` | [View run](https://github.com/saeedhosan/sendocs/actions/runs/45349960068) |
| 97 | 2026-11-23 19:11:21 | workflow_dispatch | `main` | [View run](https://github.com/saeedhosan/sendocs/actions/runs/45246296425) |
| 96 | 2026-11-23 19:11:14 | workflow_dispatch | `main` | [View run](https://github.com/saeedhosan/sendocs/actions/runs/45246274455) |
| 95 | 2026-11-23 19:11:05 | workflow_dispatch | `main` | [View run](https://github.com/saeedhosan/sendocs/actions/runs/45246248597) |
| 94 | 2026-11-23 19:10:49 | workflow_dispatch | `main` | [View run](https://github.com/saeedhosan/sendocs/actions/runs/45246200872) |
| 93 | 2026-11-23 18:18:06 | workflow_dispatch | `main` | [View run](https://github.com/saeedhosan/sendocs/actions/runs/45236907950) |
| 92 | 2026-11-23 18:17:51 | workflow_dispatch | `main` | [View run](https://github.com/saeedhosan/sendocs/actions/runs/45236863619) |
| 91 | 2026-11-23 18:17:25 | workflow_dispatch | `main` | [View run](https://github.com/saeedhosan/sendocs/actions/runs/45236786676) |
| 90 | 2026-11-23 18:17:00 | workflow_dispatch | `main` | [View run](https://github.com/saeedhosan/sendocs/actions/runs/45236711870) |
| 89 | 2026-11-23 17:17:42 | workflow_dispatch | `main` | [View run](https://github.com/saeedhosan/sendocs/actions/runs/45226081903) |
| 88 | 2026-11-23 17:17:22 | workflow_dispatch | `main` | [View run](https://github.com/saeedhosan/sendocs/actions/runs/45226022175) |
| 87 | 2026-11-23 17:17:00 | workflow_dispatch | `main` | [View run](https://github.com/saeedhosan/sendocs/actions/runs/45225953131) |
| 86 | 2026-11-23 17:16:36 | workflow_dispatch | `main` | [View run](https://github.com/saeedhosan/sendocs/actions/runs/45225879606) |
| 81 | 2026-11-23 15:47:42 | workflow_dispatch | `main` | [View run](https://github.com/saeedhosan/sendocs/actions/runs/45209200945) |
| 80 | 2026-11-22 19:12:07 | workflow_dispatch | `main` | [View run](https://github.com/saeedhosan/sendocs/actions/runs/45059402388) |
| 79 | 2026-11-22 19:10:04 | pull_request | `docs/scalability-plan` | [View run](https://github.com/saeedhosan/sendocs/actions/runs/45059197061) |
| 78 | 2026-11-22 19:08:30 | pull_request | `docs/scalability-plan` | [View run](https://github.com/saeedhosan/sendocs/actions/runs/45059043001) |
| 77 | 2026-11-22 19:04:41 | pull_request | `docs/scalability-plan` | [View run](https://github.com/saeedhosan/sendocs/actions/runs/45058663788) |
| 76 | 2026-11-22 19:04:01 | pull_request | `docs/scalability-plan` | [View run](https://github.com/saeedhosan/sendocs/actions/runs/45058600877) |
| 75 | 2026-11-22 19:02:29 | pull_request | `docs/scalability-plan` | [View run](https://github.com/saeedhosan/sendocs/actions/runs/45058450924) |
| 74 | 2026-11-22 19:00:49 | pull_request | `docs/scalability-plan` | [View run](https://github.com/saeedhosan/sendocs/actions/runs/45058284680) |
| 73 | 2026-11-22 18:25:38 | pull_request | `perf/nginx-upstream-keepalive` | [View run](https://github.com/saeedhosan/sendocs/actions/runs/45055012580) |
| 72 | 2026-11-22 18:25:17 | pull_request | `perf/nginx-upstream-keepalive` | [View run](https://github.com/saeedhosan/sendocs/actions/runs/45054976309) |
| 71 | 2026-11-22 18:25:04 | pull_request | `perf/nginx-upstream-keepalive` | [View run](https://github.com/saeedhosan/sendocs/actions/runs/45054954225) |
| 70 | 2026-11-22 17:59:51 | pull_request | `perf/nginx-upstream-keepalive` | [View run](https://github.com/saeedhosan/sendocs/actions/runs/45052519556) |
| 69 | 2026-11-22 17:43:22 | pull_request | `perf/nginx-upstream-keepalive` | [View run](https://github.com/saeedhosan/sendocs/actions/runs/45051031204) |
| 68 | 2026-11-22 16:46:18 | pull_request | `perf/auth-login-session` | [View run](https://github.com/saeedhosan/sendocs/actions/runs/45045679262) |
| 67 | 2026-11-22 15:36:39 | pull_request | `perf/nginx-upstream-keepalive` | [View run](https://github.com/saeedhosan/sendocs/actions/runs/45039271327) |
| 66 | 2026-11-22 15:34:41 | pull_request | `perf/separate-load-generator` | [View run](https://github.com/saeedhosan/sendocs/actions/runs/45039084993) |
| 65 | 2026-11-22 13:18:10 | pull_request | `perf/separate-load-generator` | [View run](https://github.com/saeedhosan/sendocs/actions/runs/45026754549) |
| 64 | 2026-11-22 12:18:14 | pull_request | `perf/separate-load-generator` | [View run](https://github.com/saeedhosan/sendocs/actions/runs/45021572844) |
| 63 | 2026-11-22 12:17:09 | pull_request | `perf/separate-load-generator` | [View run](https://github.com/saeedhosan/sendocs/actions/runs/45021479695) |
| 62 | 2026-11-22 11:16:32 | pull_request | `perf/separate-load-generator` | [View run](https://github.com/saeedhosan/sendocs/actions/runs/45016504934) |
| 61 | 2026-11-22 11:00:52 | pull_request | `perf/separate-load-generator` | [View run](https://github.com/saeedhosan/sendocs/actions/runs/45015193978) |
| 60 | 2026-11-22 10:11:19 | pull_request | `perf/separate-load-generator` | [View run](https://github.com/saeedhosan/sendocs/actions/runs/45011195748) |
| 59 | 2026-11-22 10:11:09 | pull_request | `perf/separate-load-generator` | [View run](https://github.com/saeedhosan/sendocs/actions/runs/45011180428) |
| 58 | 2026-11-22 10:09:03 | pull_request | `perf/separate-load-generator` | [View run](https://github.com/saeedhosan/sendocs/actions/runs/45011001573) |
| 57 | 2026-11-22 10:06:30 | pull_request | `perf/separate-load-generator` | [View run](https://github.com/saeedhosan/sendocs/actions/runs/45010789600) |
| 56 | 2026-11-21 15:24:02 | pull_request | `perf/separate-load-generator` | [View run](https://github.com/saeedhosan/sendocs/actions/runs/44918976937) |
| 55 | 2026-11-21 15:23:23 | pull_request | `perf/separate-load-generator` | [View run](https://github.com/saeedhosan/sendocs/actions/runs/44918920580) |
| 54 | 2026-11-21 15:14:29 | pull_request | `perf/separate-load-generator` | [View run](https://github.com/saeedhosan/sendocs/actions/runs/44918123192) |
| 53 | 2026-11-21 15:04:07 | pull_request | `perf/separate-load-generator` | [View run](https://github.com/saeedhosan/sendocs/actions/runs/44917182590) |
| 52 | 2026-11-21 15:04:03 | pull_request | `perf/separate-load-generator` | [View run](https://github.com/saeedhosan/sendocs/actions/runs/44917176783) |
| 51 | 2026-11-21 15:03:57 | pull_request | `perf/separate-load-generator` | [View run](https://github.com/saeedhosan/sendocs/actions/runs/44917167394) |
| 50 | 2026-11-21 15:03:36 | pull_request | `perf/separate-load-generator` | [View run](https://github.com/saeedhosan/sendocs/actions/runs/44917134163) |
| 49 | 2026-11-21 15:03:31 | pull_request | `perf/separate-load-generator` | [View run](https://github.com/saeedhosan/sendocs/actions/runs/44917128102) |
| 48 | 2026-11-21 15:03:12 | pull_request | `perf/separate-load-generator` | [View run](https://github.com/saeedhosan/sendocs/actions/runs/44917099655) |
| 47 | 2026-11-21 15:03:02 | pull_request | `perf/separate-load-generator` | [View run](https://github.com/saeedhosan/sendocs/actions/runs/44917083781) |
| 46 | 2026-11-21 15:02:40 | pull_request | `perf/separate-load-generator` | [View run](https://github.com/saeedhosan/sendocs/actions/runs/44917051207) |
| 45 | 2026-11-21 15:02:24 | pull_request | `perf/separate-load-generator` | [View run](https://github.com/saeedhosan/sendocs/actions/runs/44917030173) |
| 44 | 2026-11-21 15:02:19 | pull_request | `perf/separate-load-generator` | [View run](https://github.com/saeedhosan/sendocs/actions/runs/44917021607) |
| 43 | 2026-11-21 15:02:05 | pull_request | `perf/separate-load-generator` | [View run](https://github.com/saeedhosan/sendocs/actions/runs/44917000992) |
| 42 | 2026-11-21 15:02:02 | pull_request | `perf/separate-load-generator` | [View run](https://github.com/saeedhosan/sendocs/actions/runs/44916994383) |
| 41 | 2026-11-21 15:01:42 | pull_request | `perf/separate-load-generator` | [View run](https://github.com/saeedhosan/sendocs/actions/runs/44916965146) |
| 40 | 2026-11-21 15:01:35 | pull_request | `perf/separate-load-generator` | [View run](https://github.com/saeedhosan/sendocs/actions/runs/44916953520) |
| 39 | 2026-11-21 14:55:27 | pull_request | `perf/separate-load-generator` | [View run](https://github.com/saeedhosan/sendocs/actions/runs/44916430365) |
| 38 | 2026-11-21 14:55:13 | pull_request | `perf/separate-load-generator` | [View run](https://github.com/saeedhosan/sendocs/actions/runs/44916410379) |
| 37 | 2026-11-20 16:49:40 | pull_request | `perf/separate-load-generator` | [View run](https://github.com/saeedhosan/sendocs/actions/runs/44777236868) |
| 36 | 2026-11-20 16:33:06 | workflow_dispatch | `main` | [View run](https://github.com/saeedhosan/sendocs/actions/runs/44774505290) |
| 35 | 2026-11-20 16:31:44 | workflow_dispatch | `main` | [View run](https://github.com/saeedhosan/sendocs/actions/runs/44774281344) |
| 34 | 2026-11-20 12:47:09 | workflow_dispatch | `main` | [View run](https://github.com/saeedhosan/sendocs/actions/runs/44738682433) |
| 33 | 2026-11-19 06:37:55 | workflow_dispatch | `main` | [View run](https://github.com/saeedhosan/sendocs/actions/runs/44473574188) |
| 32 | 2026-11-18 15:34:54 | pull_request | `feat/auto-generate-performance-summary` | [View run](https://github.com/saeedhosan/sendocs/actions/runs/44337286230) |
| 31 | 2026-11-18 15:06:44 | workflow_dispatch | `main` | [View run](https://github.com/saeedhosan/sendocs/actions/runs/44331806484) |
| 30 | 2026-11-18 14:23:35 | workflow_dispatch | `main` | [View run](https://github.com/saeedhosan/sendocs/actions/runs/44323746666) |
| 29 | 2026-11-18 06:47:49 | workflow_dispatch | `main` | [View run](https://github.com/saeedhosan/sendocs/actions/runs/44253988941) |
| 28 | 2026-11-18 06:37:47 | workflow_dispatch | `main` | [View run](https://github.com/saeedhosan/sendocs/actions/runs/44252743681) |
| 27 | 2026-11-18 06:28:24 | pull_request | `perf/redis-session-cache` | [View run](https://github.com/saeedhosan/sendocs/actions/runs/44251576265) |
| 26 | 2026-11-18 06:00:31 | workflow_dispatch | `main` | [View run](https://github.com/saeedhosan/sendocs/actions/runs/44248170253) |
| 25 | 2026-11-18 05:41:25 | workflow_dispatch | `main` | [View run](https://github.com/saeedhosan/sendocs/actions/runs/44245985061) |
| 24 | 2026-11-18 05:33:17 | pull_request | `fix/k6-production-runtime` | [View run](https://github.com/saeedhosan/sendocs/actions/runs/44245054363) |
| 23 | 2026-11-18 05:18:56 | pull_request | `fix/k6-production-runtime` | [View run](https://github.com/saeedhosan/sendocs/actions/runs/44243387846) |
| 22 | 2026-11-18 05:15:45 | pull_request | `fix/k6-production-runtime` | [View run](https://github.com/saeedhosan/sendocs/actions/runs/44243009718) |
| 21 | 2026-11-18 05:15:29 | pull_request | `fix/k6-production-runtime` | [View run](https://github.com/saeedhosan/sendocs/actions/runs/44242974418) |
| 20 | 2026-11-18 04:38:20 | workflow_dispatch | `main` | [View run](https://github.com/saeedhosan/sendocs/actions/runs/44238711071) |
| 19 | 2026-11-18 04:03:35 | workflow_dispatch | `main` | [View run](https://github.com/saeedhosan/sendocs/actions/runs/44234667379) |
| 18 | 2026-11-18 04:03:22 | workflow_dispatch | `main` | [View run](https://github.com/saeedhosan/sendocs/actions/runs/44234643772) |
| 17 | 2026-11-17 20:13:02 | pull_request | `improve-reports` | [View run](https://github.com/saeedhosan/sendocs/actions/runs/44166922762) |
| 16 | 2026-11-17 19:47:47 | pull_request | `improve-reports` | [View run](https://github.com/saeedhosan/sendocs/actions/runs/44162424728) |
| 15 | 2026-11-17 19:18:59 | pull_request | `benchmark/direct-api-target` | [View run](https://github.com/saeedhosan/sendocs/actions/runs/44157251103) |
| 14 | 2026-11-17 19:08:17 | pull_request | `benchmark/direct-api-target` | [View run](https://github.com/saeedhosan/sendocs/actions/runs/44155320522) |
| 13 | 2026-11-17 18:42:36 | pull_request | `benchmark/direct-api-target` | [View run](https://github.com/saeedhosan/sendocs/actions/runs/44150762606) |
| 12 | 2026-11-17 18:39:11 | pull_request | `benchmark/direct-api-target` | [View run](https://github.com/saeedhosan/sendocs/actions/runs/44150162450) |
| 11 | 2026-11-17 18:22:07 | pull_request | `benchmark/direct-api-target` | [View run](https://github.com/saeedhosan/sendocs/actions/runs/44147067448) |
| 10 | 2026-11-17 18:11:20 | pull_request | `benchmark/direct-api-target` | [View run](https://github.com/saeedhosan/sendocs/actions/runs/44145115911) |
| 9 | 2026-11-17 18:04:02 | pull_request | `benchmark/direct-api-target` | [View run](https://github.com/saeedhosan/sendocs/actions/runs/44143802667) |
| 8 | 2026-11-17 18:02:20 | pull_request | `benchmark/direct-api-target` | [View run](https://github.com/saeedhosan/sendocs/actions/runs/44143497774) |
| 7 | 2026-11-17 18:01:56 | pull_request | `benchmark/direct-api-target` | [View run](https://github.com/saeedhosan/sendocs/actions/runs/44143421798) |
| 6 | 2026-11-17 18:01:46 | pull_request | `benchmark/direct-api-target` | [View run](https://github.com/saeedhosan/sendocs/actions/runs/44143389660) |
| 5 | 2026-11-17 17:57:20 | pull_request | `benchmark/direct-api-target` | [View run](https://github.com/saeedhosan/sendocs/actions/runs/44142594901) |
| 4 | 2026-11-17 17:57:01 | pull_request | `benchmark/direct-api-target` | [View run](https://github.com/saeedhosan/sendocs/actions/runs/44142540203) |
| 3 | 2026-11-17 17:56:55 | pull_request | `benchmark/direct-api-target` | [View run](https://github.com/saeedhosan/sendocs/actions/runs/44142524210) |
| 2 | 2026-11-17 17:45:46 | pull_request | `benchmark/direct-api-target` | [View run](https://github.com/saeedhosan/sendocs/actions/runs/44140523991) |
| 1 | 2026-11-17 17:31:58 | pull_request | `benchmark/direct-api-target` | [View run](https://github.com/saeedhosan/sendocs/actions/runs/44138014620) |
