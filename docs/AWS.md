# Flowboard on AWS

What we have decided, measured and priced. Flowboard does not run on AWS yet: `BL-83` builds a small private server for one person's testing, and [BL-77](backlog/BL-77.md) waits for the maintainer to select the environment for issue #24. The cluster estimates below apply only to the Kubernetes option.

## Decisions

The maintainer decided the first three on 2027-01-01. The last two follow from the prices and limits below, and are about the test server.

1. **Lowest cost first.** One person tests. No load balancer and no second server.
2. **Use the maintainer's existing account.** It gets no sign-up credits, because AWS gives those only to people who have never had an account. Do not suggest a new account to get them.
3. **Off when nobody needs it.** The server is off by default, somebody starts it to test, and AWS stops it every night. The automatic tests run on GitHub's machines and need nothing here. A test that needs the server later starts and stops it itself.
4. **One EC2 `t4g.small` with Docker Compose and the database on its disk.** See [what the options cost](#what-the-options-cost).
5. **No open port.** Until `BL-27` is closed, the only way in is a Session Manager tunnel that ends at `localhost` on the tester's computer. It works on a computer, not on a phone. The audit cluster is the one exception: with sign-in enforced, it opens ports 80 and 443 to the maintainer's address only.

## Rules

- The account holds other things: DNS, certificates and servers. Create everything in a CloudFormation stack of its own, with its own network, and change or delete nothing outside that stack.
- The maintainer runs every command that reaches AWS, or gives an agent temporary access to that one stack. Agents do not use credentials they happen to find.
- This repository is public. Keep account numbers, domain names, addresses, email addresses and server IDs out of Git, issues and pull requests. Pass them as parameters.
- Use made-up data only. Before any real daily-driver board data lives on a server here, add off-host encrypted backups and prove a timed restore; until then these are throwaway testing machines, not a backup of the board.

## What the options cost

US dollars a month in Stockholm (`eu-north-1`), without VAT, from AWS's price lists of December 2026. Check them again before relying on a small difference. "40 hours" means that everything that can stop is stopped the rest of the time.

| Option | 40 hours | Always on |
| --- | ---: | ---: |
| **EC2 `t4g.small` with Compose, 10 GB disk** | **1.04** | **4.49** |
| The same without the free hours | 1.72 | 17.04 |
| k3s on the same server, 20 GB | 1.87 | 5.32 |
| ECS on the same server, 30 GB | 2.71 | 6.16 |
| Lightsail, 1 GB | 7 | 7 |
| ECS on Fargate, database on network storage | 1.01 | 13.31 |
| EC2 and RDS | 4.08 | 18.57 |
| ECS on Fargate and RDS | 3.67 | 25.66 |
| The same with a load balancer | 28.45 | 50.43 |
| EKS with one free `t4g.small` node (tight, not tried) | 76.13 | 79.58 |
| EKS on Fargate with RDS, load balancer and NAT | 140.22 | 188.73 |

- **Free hours.** Each month, 750 hours of `t4g.small` are free until 31 December 2027, for old accounts too. All `t4g.small` servers in an account or organization share them, so one that always runs uses nearly all. The disk and the public address are never free.
- **Costs without anybody using them:** EKS control plane 73, NAT gateway 37, load balancer 25, RDS 14, and a fixed address of a stopped server 3.65.
- **RDS** offers PostgreSQL 18 at most. Flowboard is built and tested on 19. A stopped RDS database also starts again by itself after 7 days.
- **Fargate** has no disk that survives a stop, so the database needs network storage or RDS. On EKS it also needs a NAT gateway.
- **App Runner** takes no new customers.

## What Flowboard needs

Measured with 1.0.6 in Compose on x86, with the container limits from `compose.yaml`:

| Situation | Memory for all three containers |
| --- | ---: |
| Idle, or 300 reads of an empty board | Under 200 MB |
| 10,000 archived tasks, read 12 times | 362 MB at the peak |
| Building the backend image, then the frontend image | 754 MB and 653 MB at the peak |

Without Docker, 1.0.7 needs about 140 MB with a few tasks and 225 MB with 10,000 archived ones. Node takes 116 to 193 MB of it, PostgreSQL 23 to 28 with small memory settings, and Nginx 2. This was measured on x86 on 2027-01-02, with sign-in off and not on AWS.

So a server with 0.5 GB, such as a `t3.nano`, could hold Flowboard only without Docker, with a swap file and with everything built elsewhere. It is also no saving: always on, a `t3.nano` and its address cost more than the `t4g.small` with its free hours.

Images and build files take about 1.7 GB of disk. Flowboard has **not** been run on an ARM server, which every `t4g` is. The base images and all native packages in the lockfiles exist for ARM.

## Traps

| Trap | What to do |
| --- | --- |
| `t4g` servers start in *unlimited* mode and bill extra CPU, also during the free hours | Set `CpuCredits: standard` |
| A template that looks up the newest Amazon Linux image replaces the server at the next update, and the board is gone with its disk | Look the image up once at creation, and pass the same ID to every update |
| Changed user data restarts the server but does not run again | Deploy new versions with Run Command, not through the template |
| A fixed (Elastic) address costs money while the server is off | Use an automatic address. AWS takes it back at every stop |
| The server needs a way out to fetch images, and NAT costs 37 a month | Give it a public address, and a firewall group without inbound rules |
| Amazon Linux 2023 has Docker but no Compose package (checked in release 2023.9) | Install a fixed version for `aarch64` and check its SHA-256 sum |
| Compose publishes the frontend on every interface | Set `FRONTEND_PORT=127.0.0.1:3000` |
| The tunnel needs the Session Manager plugin, which does not come with the AWS CLI | Check for it first and say how to install it |

## Later, with a real name and HTTPS

Only after `BL-27` is closed. A load balancer is not needed just for HTTPS. An ACM certificate works directly on a server if it was requested as *exportable*, which costs nothing extra. Certificates from before 17 June 2025 cannot be exported. They work only on services such as a load balancer or CloudFront, and CloudFront needs them in `us-east-1`. ACM renews an exported certificate, but putting the new one on the server is our job.

## Sources

Read on 2027-01-01: [free `t4g.small` hours](https://aws.amazon.com/ec2/faqs/), [who gets credits](https://aws.amazon.com/free/free-tier-faqs/), [price lists](https://pricing.us-east-1.amazonaws.com/offers/v1.0/aws/index.json), [RDS versions](https://docs.aws.amazon.com/AmazonRDS/latest/PostgreSQLReleaseNotes/postgresql-release-calendar.html), [CPU credits](https://docs.aws.amazon.com/AWSEC2/latest/UserGuide/burstable-performance-instances-unlimited-mode.html), [template updates](https://docs.aws.amazon.com/AWSCloudFormation/latest/TemplateReference/aws-resource-ec2-instance.html), [addresses](https://docs.aws.amazon.com/AWSEC2/latest/UserGuide/using-instance-addressing.html), [tunnels](https://docs.aws.amazon.com/systems-manager/latest/userguide/session-manager-working-with-sessions-start.html), [schedules](https://docs.aws.amazon.com/scheduler/latest/UserGuide/managing-targets-universal.html), [budgets](https://aws.amazon.com/aws-cost-management/aws-budgets/pricing/), [exporting certificates](https://docs.aws.amazon.com/acm/latest/userguide/export-public-certificate.html).
