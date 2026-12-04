## Performance Metrics

The following tables summarize the representative load-test results for each workload at 1k, 2k, and 3k concurrent virtual users.

To keep the comparison consistent, the summary uses the 30-minute run for each virtual-user target. The linked target values open the corresponding GitHub Actions workflow run.

### Landing

| Target VUs | Throughput (RPS) | p95 Latency | Failure Rate |
| ----------: | ---------------: | ----------: | -----------: |
| [1,000](https://github.com/saeedhosan/sendocs/actions/runs/45236907950) | 14,268.05 | 76.18 ms | 0.00% |
| [2,000](https://github.com/saeedhosan/sendocs/actions/runs/45246296425) | 13,683.86 | 153.16 ms | 0.00% |
| [3,000](https://github.com/saeedhosan/sendocs/actions/runs/46116819350) | 13,396.87 | 235.00 ms | 0.00% |

### Authentication

| Target VUs | Throughput (RPS) | p95 Latency | Failure Rate |
| ----------: | ---------------: | ----------: | -----------: |
| [1,000](https://github.com/saeedhosan/sendocs/actions/runs/45236907950) | 975.29 | 758.59 ms | 0.00% |
| [2,000](https://github.com/saeedhosan/sendocs/actions/runs/45246296425) | 509.42 | 4,630.31 ms | 0.00% |
| [3,000](https://github.com/saeedhosan/sendocs/actions/runs/46116819350) | 952.13 | 3,640.88 ms | 0.00% |

### Client Portal

| Target VUs | Throughput (RPS) | p95 Latency | Failure Rate |
| ----------: | ---------------: | ----------: | -----------: |
| [1,000](https://github.com/saeedhosan/sendocs/actions/runs/45236907950) | 560.46 | 1,134.49 ms | 0.00% |
| [2,000](https://github.com/saeedhosan/sendocs/actions/runs/45246296425) | 940.00 | 1,439.84 ms | 0.00% |
| [3,000](https://github.com/saeedhosan/sendocs/actions/runs/46116819350) | 928.82 | 2,955.77 ms | 0.00% |

### Owner Portal

| Target VUs | Throughput (RPS) | p95 Latency | Failure Rate |
| ----------: | ---------------: | ----------: | -----------: |
| [1,000](https://github.com/saeedhosan/sendocs/actions/runs/45236907950) | 462.35 | 2,215.85 ms | 0.00% |
| [2,000](https://github.com/saeedhosan/sendocs/actions/runs/45246296425) | 862.43 | 2,401.90 ms | 0.00% |
| [3,000](https://github.com/saeedhosan/sendocs/actions/runs/46116819350) | 856.43 | 3,967.21 ms | 0.00% |

All summarized runs used a 30-minute test duration. The 1k run used an AMD EPYC 7763 runner; the 2k and 3k runs used an AMD EPYC 9V45 runner. Each runner had 4 vCPUs and 15.6 GiB RAM. Results are observed measurements and should be interpreted with the runner hardware difference in mind.
