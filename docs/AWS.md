# Flowboard on AWS

What we have decided, measured and priced. The scripts for the browser version (`BL-70`) and a private test server (`BL-83`) ran on AWS on 2027-01-02, all but `demo.sh remove`. [BL-77](backlog/BL-77.md) waits for the maintainer to select the environment for issue #24. The cluster estimates below apply only to the Kubernetes option.

## Commands

The scripts use your own AWS credentials, show the account, and ask before they create or delete anything. Both have `status` and `help`.

| To | Run |
| --- | --- |
| Put the browser version online, or update it | `aws/demo/demo.sh publish` |
| Hide, show or delete it | `aws/demo/demo.sh off`, `on` or `remove` |
| Create the test server, with a cost alert | `aws/dev-server/server.sh create --email <address>` |
| Use the test server | `aws/dev-server/server.sh start`, `open` and `stop` |
| Change its version, or when AWS stops it | `aws/dev-server/server.sh deploy`, or `schedule <HH:MM>` |
| Delete the test server and its board | `aws/dev-server/server.sh remove` |

`open` needs AWS's Session Manager plugin.

## Decisions

The maintainer decided the first three on 2027-01-01 and the fourth on 2027-01-02. The last two follow from the prices and limits below.

1. **Lowest cost first.** One person tests. No load balancer and no second server.
2. **Use the maintainer's existing account.** It gets no sign-up credits, because AWS gives those only to people who have never had an account. Do not suggest a new account to get them.
3. **Off when nobody needs it.** Somebody starts the server to test, and AWS stops it every night. The automatic tests run on GitHub's machines and need nothing here.
4. **The public page has no server.** It is the browser version on S3 and CloudFront. A board on a server goes online only after sign-in (`BL-27`).
5. **One EC2 `t4g.small` with Docker Compose and the database on its disk.** See [what the options cost](#what-the-options-cost).
6. **No open port.** Until `BL-27` is closed, the only way in is a Session Manager tunnel that ends at `localhost` on the tester's computer. It works on a computer, not on a phone. The audit cluster is the one exception: with sign-in enforced, it opens ports 80 and 443 to the maintainer's address only.

## Rules

- The account holds other things: DNS, certificates and servers. Create everything in a CloudFormation stack of its own, with its own network, and change or delete nothing outside that stack.
- The maintainer runs every command that reaches AWS, or gives an agent temporary access to that one stack. Agents do not use credentials they happen to find.
- This repository is public. Keep account numbers, domain names, addresses, email addresses and server IDs out of Git, issues and pull requests. Pass them as parameters.
- Use made-up data only. Before any real daily-driver board data lives on a server here, add off-host encrypted backups and prove a timed restore; until then these are throwaway testing machines, not a backup of the board.

## The browser version

- **A browser keeps a separate board for every address.** Export yours before you move here, and before `remove`: a deleted address never comes back.
- CloudFront's **Free plan** costs nothing and never bills for more. It covers 1 million requests and 100 GB a month. An account can have three, but none while it is on AWS's own Free Tier plan.
- The plan requires a firewall (web ACL), which costs 5 dollars a month without the plan. The template makes both, and `publish` checks the plan every time.
- `off` answers 403, and `on` brings the address back. `remove` turns it off, ends the plan and deletes the rest.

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
| EKS with one free `t4g.small` node (tight, not tried) | 76.13 | 79.58 |
| EKS on Fargate with RDS, load balancer and NAT | 140.22 | 188.73 |

- **Free hours.** Each month, 750 hours of `t4g.small` are free until 31 December 2027, for old accounts too. All `t4g.small` servers in an account or organization share them, so one that always runs uses nearly all. The disk and the public address are never free.
- **Costs without anybody using them:** EKS control plane 73, NAT gateway 37, load balancer 25, RDS 14, and a fixed address of a stopped server 3.65.
- **RDS** offers PostgreSQL 18 at most. Flowboard is built and tested on 19. A stopped RDS database also starts again by itself after 7 days.
- **Fargate** has no disk that survives a stop, so the database needs network storage or RDS. On EKS it also needs a NAT gateway.
- **App Runner** takes no new customers.

## What Flowboard needs

Measured with 1.0.6 in Compose on x86, with its container limits:

| Situation | Memory for all three containers |
| --- | ---: |
| Idle, or 300 reads of an empty board | Under 200 MB |
| 10,000 archived tasks, read 12 times | 362 MB at the peak |
| Building the backend image, then the frontend image | 754 MB and 653 MB at the peak |

Without Docker, 1.0.7 needs about 140 MB with a few tasks and 225 MB with 10,000 archived ones (x86, sign-in off). Node takes most of it.

So a server with 0.5 GB, such as a `t3.nano`, could hold Flowboard only without Docker, with a swap file and built elsewhere. It saves nothing either: always on, it costs more than a `t4g.small` with its free hours.

Images and build files take about 1.7 GB. In an Amazon Linux container on x86 the first start used 38 seconds of processor time and managed with 1,200 MB and no swap file. On a `t4g.small` (ARM) the board answered in about six minutes, with 3.6 GB of disk in use.

## Traps

| Trap | What to do |
| --- | --- |
| `t4g` servers start in *unlimited* mode and bill extra CPU, also during the free hours | Set `CPUCredits: standard`. The server then starts without credits at 40% of one core, so the first build is slow |
| Looking up the newest Amazon Linux image at an update replaces the server, and the board is gone with its disk | Look it up once, when the server is created |
| Changed user data restarts the server but does not run again | Deploy new versions with Run Command, not through the template |
| A fixed (Elastic) address costs money while the server is off | Use an automatic address. AWS takes it back at every stop |
| The server needs a way out to fetch images, and NAT costs 37 a month | Give it a public address, and a firewall group without inbound rules |
| Amazon Linux 2023 has Docker but no Compose package (release 2023.12) | Install a fixed version for `aarch64` and check its SHA-256 sum |
| Its buildx is too old for `docker compose build` | Build with `docker build`, and start with `docker compose up --no-build` |
| CloudFormation has no budgets in Stockholm | The script makes the cost alert itself, and `remove` deletes it |

## Later, with a real name and HTTPS

Only after `BL-27` is closed. A load balancer is not needed just for HTTPS. An ACM certificate works directly on a server if it was requested as *exportable*, which costs nothing extra. Certificates from before 17 June 2025 cannot be exported, and work only on services such as a load balancer or CloudFront (in `us-east-1`). ACM renews an exported certificate, but putting the new one on the server is our job.

## Sources

Read on 2027-01-01: [free `t4g.small` hours](https://aws.amazon.com/ec2/faqs/), [who gets credits](https://aws.amazon.com/free/free-tier-faqs/), [price lists](https://pricing.us-east-1.amazonaws.com/offers/v1.0/aws/index.json), [RDS versions](https://docs.aws.amazon.com/AmazonRDS/latest/PostgreSQLReleaseNotes/postgresql-release-calendar.html), [CPU credits](https://docs.aws.amazon.com/AWSEC2/latest/UserGuide/burstable-performance-instances-unlimited-mode.html), [template updates](https://docs.aws.amazon.com/AWSCloudFormation/latest/TemplateReference/aws-resource-ec2-instance.html), [addresses](https://docs.aws.amazon.com/AWSEC2/latest/UserGuide/using-instance-addressing.html), [exporting certificates](https://docs.aws.amazon.com/acm/latest/userguide/export-public-certificate.html). Read on 2027-01-02: [CloudFront plans](https://docs.aws.amazon.com/AmazonCloudFront/latest/DeveloperGuide/flat-rate-pricing-plan.html), [firewall prices](https://aws.amazon.com/waf/pricing/), [credits in standard mode](https://docs.aws.amazon.com/AWSEC2/latest/UserGuide/burstable-performance-instances-standard-mode-concepts.html).
