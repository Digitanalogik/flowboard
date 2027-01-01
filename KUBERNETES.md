# Flowboard Kubernetes deployment for the local LAN

This deployment targets the existing kubeadm cluster and exposes Flowboard at:

```text
http://10.15.10.4:30080
```

Only the frontend is exposed. Nginx serves React and proxies `/api` to the internal NestJS Service. The backend and PostgreSQL remain `ClusterIP` services and are restricted with NetworkPolicies.

> **Security boundary (`AUD-29`):** the base and `lan-nodeport` ConfigMaps keep `AUTH_MODE=disabled_trusted_lan`, so every client that can reach the NodePort can create, change, archive, and permanently delete data. OIDC session sign-in (`AUTH_MODE=enforced`, `BL-49`), the default-deny `RequestPrincipal` guard (`BL-48`), and the Kubernetes OIDC wiring (`BL-53`: a `backend-to-oidc` egress component included only by `public-ingress` allowing TCP/443 to public addresses, `OIDC_CLIENT_SECRET` from the external `flowboard-oidc` Secret, and `/api/docs*` gated behind the session inside the shared read budget) are delivered, but **`BL-27` is not closed**: live staging evidence and human security sign-off on [issue #24](https://github.com/Digitanalogik/flowboard/issues/24) are still outstanding. The pinned `1.0.5` application images were built before the auth code existed and ignore `AUTH_MODE`, so an enforcing deployment must run a reviewed candidate build. Restrict TCP/30080 strictly to the trusted LAN. **Never expose Flowboard to the public internet** until Wave 4's Public-Internet Launch Gate (`BL-42` TLS/Ingress/rate-limiting overlay + `BL-27`, detailed in [`docs/ROADMAP_BACKLOG.md`](docs/ROADMAP_BACKLOG.md)) is deployed and passes negative-access verification.

## Runtime and trust-boundary contract

| Boundary                     | Address/port                      | Visibility          |
| ---------------------------- | --------------------------------- | ------------------- |
| Browser origin               | `http://10.15.10.4:30080`         | Trusted LAN         |
| Browser API path             | `/api`                            | Same browser origin |
| NodePort Service             | node TCP `30080` → Service `3000` | LAN edge            |
| Frontend container           | Nginx TCP `3000`                  | Pod network only    |
| Backend Service/container    | `backend:8080` → TCP `8080`       | Namespace only      |
| PostgreSQL Service/container | `database:5432` → TCP `5432`      | Backend only        |

The Nginx proxy preserves `$http_host`, including NodePort `30080`. The LAN overlay configures NestJS CORS for the exact public origin. If the node address or NodePort changes, update both fields together.

### Database TLS posture

The shipped ConfigMap sets `DB_SSL=false`, so every process that reads `backend/src/database/data-source.ts` — the backend Deployment, its `database-migration` init container and the TypeORM CLI — talks plain TCP to `database:5432` inside the default-deny NetworkPolicy boundary. When an operator does turn TLS on, the backend verifies the server certificate by default:

| Variable                     | Default | Effect                                                                                                                   |
| ---------------------------- | ------- | ------------------------------------------------------------------------------------------------------------------------ |
| `DB_SSL`                     | `false` | Only the literal `true` enables TLS; the ConfigMap value keeps the plain-socket connection                                |
| `DB_SSL_CA`                  | unset   | Path to the PEM trust anchor; mount the CA into the Pod and point at it, because a missing or unreadable file aborts startup |
| `DB_SSL_REJECT_UNAUTHORIZED` | `true`  | Only the literal `false` disables verification — a local self-signed testing opt-out that is ignored unless `DB_SSL=true` |

| Environment                                        | Resolved TLS options                                   |
| -------------------------------------------------- | ------------------------------------------------------ |
| `DB_SSL` unset or `false`                          | `false` — plain socket (current manifests)             |
| `DB_SSL=true`                                      | `{ rejectUnauthorized: true }` — untrusted servers fail |
| `DB_SSL=true` + `DB_SSL_CA=<path>`                 | `{ ca, rejectUnauthorized: true }`                     |
| `DB_SSL=true` + `DB_SSL_REJECT_UNAUTHORIZED=false` | `{ rejectUnauthorized: false }` — local testing only   |

Enabling TLS in-cluster therefore needs a server certificate whose SAN matches the `database` Service name, the CA mounted into the backend Pod, and the same three variables added to the ConfigMap. `DB_SSL_REJECT_UNAUTHORIZED=false` disables the guarantee the certificate would give, so keep it out of shared deployments; it exists only for local self-signed test servers.

Backup and restore connections are governed separately, by libpq rather than by `DB_SSL`: the `flowboard-backup` CronJob runs `pg_dump` against `PGHOST=database` / `PGPORT=5432` and sets no `PGSSLMODE`, so libpq's own default applies; the host-side `kubernetes/scripts/backup-database.sh` and `restore-database.sh` run `pg_dump`/`pg_restore` with `--host=127.0.0.1` inside the database Pod, which is loopback with no TLS. Turning TLS on for backups means adding `PGSSLMODE=verify-full` plus `PGSSLROOTCERT` (and the CA mount) to the CronJob, independently of the backend's `DB_SSL*` variables.

## Included resources

- Restricted Pod Security namespace `flowboard`
- hashed ConfigMaps for non-secret runtime configuration and the role-init/backup scripts
- separate external Kubernetes Secrets for the bootstrap database administrator and the least-privilege application role (`BL-25`), plus the optional `flowboard-oidc` Secret carrying `OIDC_CLIENT_SECRET` for a confidential OIDC client (`BL-53`)
- non-root frontend and backend Deployments
- one-replica PostgreSQL StatefulSet with a 10 GiB `ReadWriteOnce` PVC and a fresh-install role-init script
- migration init container running as the non-superuser application role, plus separate liveness/readiness probes
- ClusterIP Services for backend and database
- NodePort Service for the frontend in the LAN overlay
- resource requests/limits, read-only root filesystems and dropped capabilities
- digest-pinned base images (`@sha256`) and immutable application tag references
- default-deny NetworkPolicies plus only the required DNS, application and backup flows, with an `oidc-egress` Kustomize component adding TCP/443 to public addresses for the OIDC issuer only in `public-ingress` (`BL-53`)
- optional scheduled backup CronJob writing verified dumps to a 5 GiB `flowboard-backups` PVC
- external-route smoke test, atomic backup/restore scripts and manifest validation tests

## Prerequisites

Verify the selected cluster and basic capabilities before changing anything:

```bash
kubectl config current-context
kubectl get nodes -o wide
kubectl get storageclass
kubectl -n kube-system get pods -l k8s-app=kube-dns
```

The manifests assume:

- Kubernetes 1.27 or newer; the target cluster's 1.33 API supports all used fields;
- a default dynamic StorageClass for the 10 GiB claim;
- a CNI that enforces `networking.k8s.io/v1` NetworkPolicy;
- NodePort `30080` is free and allowed by the API server's NodePort range;
- application images are imported into containerd or available from a node-reachable registry.

If `kubectl get storageclass` shows no `(default)` class, add `storageClassName` under `volumeClaimTemplates[].spec` in an environment overlay before applying. Do not delete or recreate a PVC merely to change storage settings.

## Fresh-install policy & immutable tags

The commands below describe the pinned `1.0.5` configuration. Never rebuild an existing release tag from changed sources; select a new immutable tag (e.g., `1.0.6`) and update every image reference together before publishing. See [`docs/ROADMAP_BACKLOG.md`](docs/ROADMAP_BACKLOG.md) for outstanding `P0` release gates.

**Fresh installs only (`BL-33`, `AUD-28`, `AUD-38`):** Flowboard supports no legacy installation — there are no `kanban-data` volumes, `kanban` / `kanban_app` credentials, or PostgreSQL 17 `PGDATA` directories to upgrade. If a cluster still carries pre-rebrand StatefulSets, PVCs, or `PGDATA` volumes, delete them (the StatefulSet plus its PVCs, or the whole namespace) so the next apply provisions a fresh volume: the Postgres entrypoint then runs `initdb` and the `database-migration` init container builds the current schema from scratch. Never rebind an old volume: `StatefulSet` `selector` and `volumeClaimTemplates` are immutable, and an already-initialized `PGDATA` skips entrypoint role/database creation while `pg_isready` still reports `Ready`, stranding the migration init container (`AUD-38`).

**Separated database roles (`BL-25`, `AUD-38`):** A fresh install creates a bootstrap administrator (`DB_ADMIN_USER=flowboard_admin`, password from the `flowboard-database-admin` Secret) and a least-privilege application role (`DB_USER=flowboard_app`, password from `flowboard-database`) through the read-only `10-flowboard-app-role.sh` init script. The backend and its migration init container connect only as `flowboard_app` (`NOSUPERUSER NOCREATEDB NOCREATEROLE NOBYPASSRLS`); the administrator is used only by PostgreSQL init, backups and restores. Because the init script runs only on a fresh `PGDATA`, existing single-role installations must follow [Credential transition](#credential-transition-for-existing-installations) or start from a fresh volume.

## 1. Build immutable application images

Run from the repository root. The exact image names and tags must match the overlay.

Using Podman:

```bash
podman build -t localhost/digitanalogik/flowboard-backend:1.0.5 ./backend
podman build -t localhost/digitanalogik/flowboard-frontend:1.0.5 ./frontend
podman save --format docker-archive --multi-image-archive \
  -o /tmp/flowboard-images-1.0.5.tar \
  localhost/digitanalogik/flowboard-backend:1.0.5 \
  localhost/digitanalogik/flowboard-frontend:1.0.5
```

Docker can be used equivalently:

```bash
docker build -t localhost/digitanalogik/flowboard-backend:1.0.5 ./backend
docker build -t localhost/digitanalogik/flowboard-frontend:1.0.5 ./frontend
docker save -o /tmp/flowboard-images-1.0.5.tar \
  localhost/digitanalogik/flowboard-backend:1.0.5 \
  localhost/digitanalogik/flowboard-frontend:1.0.5
```

Import the archive on **every schedulable node**. For the current single-node containerd setup:

```bash
sudo ctr -n k8s.io images import /tmp/flowboard-images-1.0.5.tar
sudo ctr -n k8s.io images list | grep -E 'flowboard-(backend|frontend).*1.0.5'
```

The manifests use `imagePullPolicy: IfNotPresent`. `localhost/digitanalogik` is the requested application image prefix; building a tag does not create or start a registry. Import these exact names into each node as above, or push them to a registry actually reachable by the node. Never replace the contents of tag `1.0.5`; build a new tag for each release. In a multi-node setup, prefer a node-reachable private registry and change `newName`/`newTag` in `kubernetes/overlays/lan-nodeport/kustomization.yaml`.

## 2. Create the namespace and database Secrets

Both Secrets are intentionally absent from source control and rendered manifests. `flowboard-database-admin` holds the bootstrap superuser password (`ADMIN_PASSWORD`) used only by PostgreSQL initialization, backup and restore; `flowboard-database` keeps the application role password (`DB_PASSWORD`) used by the backend and its migration init container.

```bash
kubectl apply -f kubernetes/base/namespace.yaml
read -rsp "Flowboard PostgreSQL bootstrap admin password: " FLOWBOARD_DB_ADMIN_PASSWORD; echo
kubectl -n flowboard create secret generic flowboard-database-admin \
  --from-literal=ADMIN_PASSWORD="$FLOWBOARD_DB_ADMIN_PASSWORD" \
  --dry-run=client -o yaml | kubectl apply -f -
unset FLOWBOARD_DB_ADMIN_PASSWORD
read -rsp "Flowboard application role password: " FLOWBOARD_DB_PASSWORD; echo
kubectl -n flowboard create secret generic flowboard-database \
  --from-literal=DB_PASSWORD="$FLOWBOARD_DB_PASSWORD" \
  --dry-run=client -o yaml | kubectl apply -f -
unset FLOWBOARD_DB_PASSWORD
```

Both passwords must be non-empty and different. The init script creates the application role only on a fresh `PGDATA`; never copy production Secrets into a disposable test environment.

An OIDC deployment whose provider client is confidential also needs an external `flowboard-oidc` Secret holding `OIDC_CLIENT_SECRET` (`BL-53`):

```bash
read -rsp "OIDC client secret: " FLOWBOARD_OIDC_CLIENT_SECRET; echo
kubectl -n flowboard create secret generic flowboard-oidc \
  --from-literal=OIDC_CLIENT_SECRET="$FLOWBOARD_OIDC_CLIENT_SECRET" \
  --dry-run=client -o yaml | kubectl apply -f -
unset FLOWBOARD_OIDC_CLIENT_SECRET
```

The backend Deployment reads that key through an optional `secretKeyRef`, so a public PKCE client (no client secret) boots and signs in without creating the Secret. Non-secret provider identity (`OIDC_ISSUER`, `OIDC_CLIENT_ID`, claim and role mapping) lives in the ConfigMap; `OIDC_CLIENT_SECRET` is never placed there.

For long-lived production use, prefer an external secret manager or encrypted Secret workflow. A Kubernetes Secret is base64-encoded, not intrinsically encrypted in etcd.

## 3. Render and validate before applying

```bash
kubectl kustomize kubernetes/overlays/lan-nodeport > /tmp/flowboard-lan.yaml
./kubernetes/scripts/validate-manifests.sh
./kubernetes/scripts/test-backup-scripts.sh
kubectl apply --dry-run=server -f /tmp/flowboard-lan.yaml
kubectl diff -k kubernetes/overlays/lan-nodeport || true
```

`validate-manifests.sh` renders the base, LAN and public ingress overlays and checks Restricted PSS fields, default-deny NetworkPolicies, the public-ingress-only `backend-to-oidc` component, the `flowboard-oidc` secret reference, the per-overlay auth posture (`disabled_trusted_lan` on base/LAN, enforced on public-ingress), the backup CronJob/PVC wiring, separated role wiring, Compose hardening, and `@sha256` digest pins (it requires `kubectl`, `python3`, and PyYAML). `test-backup-scripts.sh` proves failure, interruption, truncation and existing-archive preservation behavior for the backup scripts without touching a database. `./kubernetes/scripts/verify-disaster-recovery.sh` runs the full disposable Docker/PostgreSQL 19 drill: fresh role-init install, denied admin operations as `flowboard_app`, app-role migrations and HTTP CRUD, atomic backup failure/interruption checks, fail-closed restore guards (kubectl errors, omitted replicas, Pending backend Pods, active backup Pods), populated restore with exact data/FK/ordering verification, post-restore CRUD, and atomic rollback of a deliberately failed restore (requires Docker, Docker Compose v2, curl, jq and backend `npm ci` dependencies).

Review the rendered image names, NodePort, CORS origin, PVC sizes, resource limits and namespace. The generated ConfigMap names contain content hashes, so a configuration change automatically changes a Pod template and triggers a rollout.

## 4. Deploy and wait for the complete path

```bash
kubectl apply -k kubernetes/overlays/lan-nodeport

kubectl -n flowboard rollout status statefulset/flowboard-database --timeout=5m
kubectl -n flowboard rollout status deployment/flowboard-backend --timeout=5m
kubectl -n flowboard rollout status deployment/flowboard-frontend --timeout=5m

kubectl -n flowboard get pods,svc,pvc
kubectl -n flowboard get endpointslices
```

The backend Pod waits for PostgreSQL, executes committed TypeORM migrations once as the non-superuser application role in its init container, and then starts the API. `strategy: Recreate` and one backend replica prevent concurrent migration runners during an update. On a fresh volume, the PostgreSQL entrypoint runs the role-init script before creating the seeded schema; verify the intended role separation with:

```bash
kubectl -n flowboard exec statefulset/flowboard-database -- sh -c \
  'PGPASSWORD="$POSTGRES_PASSWORD" psql --username="$POSTGRES_USER" --dbname="$POSTGRES_DB" \
  --command="SELECT rolname, rolsuper, rolbypassrls, rolcreatedb, rolcreaterole, rolreplication FROM pg_roles ORDER BY rolname"'
```

`flowboard_app` must report `rolsuper = f`, `rolbypassrls = f`, `rolcreatedb = f`, and `rolcreaterole = f`.

Open `http://10.15.10.4:30080` from a LAN workstation.

## 5. Restrict and test LAN access

Example UFW rule—replace `<LAN_CIDR>` with the actual trusted subnet:

```bash
sudo ufw allow from <LAN_CIDR> to any port 30080 proto tcp comment 'Flowboard trusted LAN'
sudo ufw status numbered
```

Kubernetes networking can traverse host firewall paths differently depending on kube-proxy and the CNI. Verify from both an allowed LAN client and a network that should be denied. NetworkPolicy protects Pod-to-Pod flows but is not a substitute for authenticating users or restricting the NodePort at the host/router boundary.

Run the supplied external-route test from a LAN machine with `curl` and `jq`:

```bash
./kubernetes/scripts/smoke-test.sh http://10.15.10.4:30080
```

It checks the frontend, proxied readiness endpoint, CORS preflight, GET, POST and DELETE through the same URL used by a browser. Temporary records are removed even if the test fails midway. `CORS_ORIGINS` must include the exact URL passed here, because the preflight check asserts the returned `Access-Control-Allow-Origin`.

The same script runs in CI (`BL-38`) against the read-only Compose stack, which mirrors these `securityContext` constraints (read-only root filesystem, dropped capabilities, `no-new-privileges`), so local and cluster verification exercise the same runtime contract.

## Public ingress overlay

**Firewalled staging only.** Use `kubernetes/overlays/public-ingress` instead of
`lan-nodeport` in a fresh, disposable cluster. Do not expose either overlay to
the Internet until BL-42 and BL-27 pass the adversarial 401/403/429 suite.
The pinned images match [the release inventory](docs/FACTS.md). Staging must
substitute reviewed candidate builds to exercise new code.

### Proxy trust and application limits

Express reads `TRUST_PROXY` at startup. Choose the setting for the shortest
path an untrusted client can take. A fixed depth is safe only when every client
passes through that exact chain and each trusted proxy supplies its real peer.
See [Express behind proxies](https://expressjs.com/en/guide/behind-proxies/).

| Path to the backend | Trusted hops | `TRUST_PROXY` |
| --- | --- | --- |
| Direct debug or integration client | Socket peer only | `false` (also unset or empty in Nest) |
| Compose or direct frontend Nginx | Nginx appends its client to XFF | `1` |
| Ingress → frontend Nginx | Socket is Nginx, XFF ends in `client, ingressPod` | `2` |

A nonnegative decimal integer selects a hop count. For variable paths, list
only trusted proxy IPs or CIDRs separated by commas. Invalid entries and
trust-all prefixes fail startup. Never trust a client subnet. Compose sets
`1` by default and binds the direct backend port to loopback for trusted
local users only. Set `false` for direct debugging. The unchanged LAN overlay
omits the setting, so a candidate backend groups users by frontend Pod unless
operators set `1` in their private LAN configuration. NodePort SNAT with
`externalTrafficPolicy: Cluster` may still present the node IP to Nginx.
Source preservation with `Local` is a separate operator decision.

The global Nest guard shares counters across controller routes by Express
`req.ip` and method tier. Positive integer settings are read at boot.

| Tier | Methods | Request limit | Window in seconds |
| --- | --- | --- | --- |
| Read | GET, HEAD, OPTIONS | `THROTTLE_READ_LIMIT=300` | `THROTTLE_READ_TTL_SEC=60` |
| Write | All others | `THROTTLE_WRITE_LIMIT=120` | `THROTTLE_WRITE_TTL_SEC=60` |

CORS preflights answered by middleware never reach the guard. The edge covers
those requests and static assets. Only `/api/health/live` and
`/api/health/ready` bypass the guard. `/api/health` consumes reads. Swagger UI
and the OpenAPI documents are registered on the HTTP adapter rather than the
Nest router, so when `ENABLE_SWAGGER` serves them the `BL-53` docs gate
increments the same per-client `read:<ip>` counter: anonymous `/api/docs*`
requests answer `401` until that shared read allowance is spent and `429`
afterwards. An app 429 carries `Retry-After` and `X-Request-Id`. In-memory
counters reset on restart and require the single backend replica with
`Recreate`. Provision shared storage before scale-out.

The sign-in endpoints carry a third, tighter budget (`THROTTLE_AUTH_LIMIT=30`
per `THROTTLE_AUTH_TTL_SEC=60` by default) keyed on the same per-client IP, so
a credential-stuffing burst cannot exhaust the board's read or write allowance
for everyone behind one NAT address. The match is case-insensitive (Express
routing is), and `GET /api/auth/session` is excluded because the SPA calls it
on every page load — counting it would let 30 refreshes lock an office out of
signing in.

| Tier | Paths | Request limit | Window in seconds |
| --- | --- | --- | --- |
| Auth | `/api/auth/*` except `GET /api/auth/session` | `THROTTLE_AUTH_LIMIT=30` | `THROTTLE_AUTH_TTL_SEC=60` |

### Enforced sign-in on Kubernetes (`BL-49`, `BL-53`)

`base` and `lan-nodeport` keep `AUTH_MODE=disabled_trusted_lan` and
`PUBLIC_INTERNET_MODE=false`, so the default LAN deployment relies on the
NodePort firewall. The `public-ingress` overlay merges `AUTH_MODE=enforced`,
`PUBLIC_INTERNET_MODE=true`, `AUTH_COOKIE_SECURE=true` and the HTTPS
`OIDC_REDIRECT_URI`; the backend refuses to boot on a public edge unless
sessions are enforced and the session cookie is `Secure`.

- **Image requirement:** both overlays still pin the immutable `1.0.5`
  application tag, which was released before the auth code landed and
  **ignores `AUTH_MODE`** (an anonymous `GET /api/tasks` returns `200` on it).
  Setting `AUTH_MODE=enforced` therefore has no effect until both image tags
  point at a reviewed candidate build carrying `BL-48`/`BL-49`/`BL-53`. Confirm
  enforcement with `curl -si "https://$HOST/api/tasks"` returning `401`.
- **Secret wiring:** `OIDC_CLIENT_SECRET` is read from the external
  `flowboard-oidc` Secret through an optional `secretKeyRef`. The ConfigMap
  carries only non-secret provider identity (`OIDC_ISSUER`, `OIDC_CLIENT_ID`,
  `OIDC_REDIRECT_URI`, claim and role mapping); the Deployment inlines no other
  non-secret environment, so no env entry can override the ConfigMap. Public
  PKCE clients leave the Secret unset and still boot.
- **OIDC egress:** the `backend-to-oidc` NetworkPolicy lives in the
  `kubernetes/components/oidc-egress` Kustomize component, included only by the
  `public-ingress` overlay. `base` and `lan-nodeport` keep DNS and database
  egress only and gain no internet access. When included, the policy allows
  TCP/443 to public addresses only; `allow-dns-egress` supplies DNS to kube-dns
  and `backend-to-database` stays the only pod-to-pod database flow. Kubernetes
  NetworkPolicy matches addresses, not hostnames: the `ipBlock` CIDR covers
  any public HTTPS issuer address and excludes cluster, private LAN, loopback,
  link-local and carrier-NAT ranges. An issuer that resolves only to a private
  address needs its CIDR added in a copy of the component.
- **Authenticated API docs:** when documentation is enabled under
  `AUTH_MODE=enforced`, `/api/docs`, `/api/docs/*`, `/api/docs-json` and
  `/api/docs-yaml` require a valid session cookie and otherwise answer `401`;
  `/api/health/live` and `/api/health/ready` stay `200` for probes. Those
  requests share the per-client read budget and answer `429` once it is spent.
  Production still serves `404` for documentation unless `ENABLE_SWAGGER=true`.
- **Account scope warning:** Flowboard is a single workspace. Any account the
  provider accepts and that resolves to no mapped role becomes a `viewer` with
  read access to the whole board (`/api/tasks` returns `200`). Role mapping
  only limits who can write: configuring `OIDC_ADMIN_EMAILS`/`OIDC_MEMBER_EMAILS`
  or group claims does not deny an unmapped account read access. With a
  provider such as Google that could be anyone with an account. Restrict the
  accepted accounts or client audience at the provider itself (for example
  Google Workspace domain or hosted-domain restrictions) before relying on
  sign-in for confidentiality.
- **Enforcing on the LAN overlay:** in a private copy, deploy a reviewed
  candidate build (not `1.0.5`), set `AUTH_MODE=enforced`, `OIDC_ISSUER`,
  `OIDC_CLIENT_ID`, `OIDC_REDIRECT_URI` and the claim/email role mapping,
  create `flowboard-oidc` when the client is confidential, and set
  `AUTH_COOKIE_SECURE=true` when TLS terminates in front of the NodePort. The
  LAN overlay deliberately includes no `oidc-egress` component; an issuer on a
  public address needs that component added in the private copy, and the
  default egress still blocks public TCP/443 otherwise.
- **Remaining gate (`BL-27`):** `/api/docs*` is no longer anonymous under
  `AUTH_MODE=enforced`, but the Public-Internet Launch Gate still requires the
  live staging evidence on [issue #24](https://github.com/Digitanalogik/flowboard/issues/24)
  and human security sign-off. Do not expose either overlay to the internet
  until those pass.

### Controller prerequisites

Provide a maintained, compatible `nginx` IngressClass, cert-manager and a
ready ClusterIssuer for the private staging DNS name. This repository installs
none of them. The [community ingress-nginx project is retired](https://kubernetes.io/blog/2025/11/11/ingress-nginx-retirement/).
Verify the installed implementation and its rendered listener configuration.
Keep TCP/80 and TCP/443 reachable only from the staging LAN. Restrict writes to
the dedicated `ingress-nginx` namespace to trusted controller operators.
If its name differs, change the patch's namespace label in the private copy.
Require NetworkPolicy enforcement and no additional frontend allow policies.

- Enforce `ssl-protocols: "TLSv1.3"`, `hsts: "true"`, `hsts-max-age: "31536000"`
  and `limit-req-status-code: "429"` on the dedicated controller. The
  [controller ConfigMap](https://kubernetes.github.io/ingress-nginx/user-guide/nginx-configuration/configmap/)
  controls these settings in community ingress-nginx. Its default rejection is
  503. The Ingress annotations alone cannot guarantee these behaviors.
- Preserve the original source address at the listener. Replace inbound XFF with
  the observed client address (`use-forwarded-headers: "false"`, no untrusted
  real-IP or PROXY protocol input). Frontend Nginx appends the ingress Pod IP.
  Redirect and terminate TLS at ingress. The frontend Nginx forwards the
  ingress `X-Forwarded-Proto` when it is present and falls back to its own
  scheme, and this overlay forces `AUTH_COOKIE_SECURE=true`, so the session
  cookie is `Secure` without relying on that hop alone. With
  `PUBLIC_INTERNET_MODE=true` the backend refuses to boot unless
  `AUTH_COOKIE_SECURE=true`.
- The edge forwards at most `256k` bodies. It uses `limit-rpm: "600"` per
  client per controller replica. Community [rate limiting](https://kubernetes.github.io/ingress-nginx/user-guide/nginx-configuration/annotations/#rate-limiting)
  computes burst from `limit-burst-multiplier: "1"`, regardless of the
  `limit-burst-size` hint. Verify the effective burst on the installed controller.

### Deploy and verify on disposable staging

Check the context and complete the storage, database and optional OIDC Secret
prerequisites above. Keep real hostnames, issuers, credentials and certificates
outside Git. Copy the manifests to a private temporary directory. Replace the
placeholder in both Ingress host fields, the CORS origin and
`OIDC_REDIRECT_URI`, set the real `OIDC_ISSUER`/`OIDC_CLIENT_ID` (and role or
email mapping), replace `flowboard-staging-issuer`, and set both image tags to
the imported `dev-<reviewed-sha>` builds. Use a staging read budget of 5 per 60
seconds in the copied ConfigMap generator. Keep the candidate replica count at
one.

```bash
kubectl config current-context
kubectl get ingressclass nginx
kubectl get clusterissuer
./kubernetes/scripts/validate-manifests.sh
kubectl kustomize kubernetes/overlays/public-ingress
stage=$(mktemp -d)
cp -R kubernetes/base "$stage/base"
cp -R kubernetes/components "$stage/components"
mkdir "$stage/overlays"
overlay="$stage/overlays/public-ingress"
cp -R kubernetes/overlays/public-ingress "$overlay"
# Make the private substitutions described above before applying.
kubectl kustomize "$overlay"
kubectl apply --dry-run=server -k "$overlay"
kubectl apply -k "$overlay"
kubectl -n flowboard rollout status deployment/flowboard-backend
kubectl -n flowboard rollout status deployment/flowboard-frontend
kubectl -n flowboard wait --for=condition=Ready certificate/flowboard-public-tls --timeout=5m
```

Record verbatim output on the staging issue using synthetic test data. Use a
client that trusts the staging CA and set `HOST` to the private DNS name.
Require an HTTP redirect preserving host and path, HTTPS HSTS with
`max-age=31536000`, a verified TLS 1.3 connection and a TLS 1.2 protocol
rejection. A certificate error or timeout does not prove version rejection.

```bash
curl -I "http://$HOST/archive"
curl -I "https://$HOST/"
openssl s_client -connect "$HOST:443" -servername "$HOST" -verify_return_error -brief -tls1_3 </dev/null
openssl s_client -connect "$HOST:443" -servername "$HOST" -brief -tls1_2 </dev/null
```

Confirm the candidate build actually enforces auth before recording any result:
the pinned `1.0.5` images ignore `AUTH_MODE` and return `200` for anonymous
reads, so the copied overlay must use the reviewed candidate image tags. An
anonymous `GET /api/tasks` returns `401` only on a build carrying the auth
code. With `ENABLE_SWAGGER=true`, the documentation routes reject anonymous
clients too while the probes stay public:

```bash
curl -si "https://$HOST/api/tasks"      # 401 without a session cookie
curl -si "https://$HOST/api/docs"       # 401 without a session cookie
curl -si "https://$HOST/api/docs-json"  # 401 without a session cookie
```

These requests spend the shared per-client read budget, which the docs requests
now count against as well. Wait 60 seconds (or restart the backend) for fresh
counters before the rate-limit probe below.

With fresh counters, `AUTH_MODE=enforced` makes the guarded `/api/health`
answer anonymous probes with `401` (not `200` as in the trusted-LAN posture),
so on a single anonymous client expect five `401`s followed by app `429` with a
request ID and sanitized body. Check controller access logs against the known
LAN source and confirm that a second client with a distinct source still gets
`401` (or `200` when it presents a valid session cookie). Both `live` and
`ready` probes are public and must return `200` during the app block.

```bash
for i in 1 2 3 4 5 6; do
  curl -si -H "X-Forwarded-For: 192.0.2.$i, 198.51.100.$i" "https://$HOST/api/health"
done
for probe in live ready; do curl -si "https://$HOST/api/health/$probe"; done
kubectl -n flowboard logs deployment/flowboard-backend --since=2m
```

For a bounded edge test, temporarily lower `limit-rpm` and `limit-burst-size`
to `5` on the disposable Ingress with a single controller replica. Wait for
reload and fresh counters. Run the following against the static root. Require
an edge 429 with no backend request in the controller log. In parallel check
the same direct path as kubelet via a loopback port-forward. Both direct
probes must stay 200 even when the edge limits external requests to all paths.

```bash
# Separate terminal, use the reserved free loopback port.
kubectl -n flowboard port-forward deployment/flowboard-backend 8180:8080
# Probe terminal
for i in $(seq 1 12); do
  curl -sSI "https://$HOST/"
  curl -si http://127.0.0.1:8180/api/health/live
  curl -si http://127.0.0.1:8180/api/health/ready
done
```

Stop the port-forward, restore the candidate budgets and recheck the rendered
settings. Confirm an unrelated namespace cannot reach the frontend Service.
Remove the Ingress and destroy the disposable staging cluster and volumes.
For rollback, remove the Ingress before switching overlays. Revert the backend
and its proxy and throttle environment together. Omitting the Compose hop
setting with the new guard pools clients under Nginx. No schema rollback is
needed. Missing staging results block merge.

## Operations

### Inspect and troubleshoot

Follow the request path in dependency order:

```bash
curl -v http://10.15.10.4:30080/api/health/ready
kubectl -n flowboard get events --sort-by=.lastTimestamp
kubectl -n flowboard get endpointslices
kubectl -n flowboard logs deployment/flowboard-frontend
kubectl -n flowboard logs deployment/flowboard-backend
kubectl -n flowboard logs deployment/flowboard-backend -c database-migration
kubectl -n flowboard logs statefulset/flowboard-database
kubectl -n flowboard describe pvc database-data-flowboard-database-0
```

Common discriminators:

- `ImagePullBackOff`: imported image name/tag does not exactly match, or it was not imported on the scheduled node.
- backend init container retries: PostgreSQL is not ready, the Secret is missing, or NetworkPolicy/DNS/storage is failing.
- `CreateContainerConfigError` / missing `flowboard-database-admin`: create both Secrets from section 2; the administrator and application passwords are separate.
- PostgreSQL logs `BL-25 init:`: the role-init script rejected an empty/missing password, a reserved name, an app role equal to `POSTGRES_USER`, or an already-existing application role. Fix the Secrets/ConfigMap and use a fresh `PGDATA` or the credential-transition procedure.
- Existing pod reports the app role is a superuser: the volume predated `BL-25` and skipped the init script; follow [Credential transition for existing installations](#credential-transition-for-existing-installations).
- `restore-database.sh` refuses to run: scale `deployment/flowboard-backend` to `0` and wait until its Pods (including `Pending` migration-init Pods) are gone; wait for any active `flowboard-backup` Job or suspend the `flowboard-backup` CronJob; restore fails closed if it cannot verify Deployment/Pod state.
- backup `CronJob` Pod `Pending`: the `flowboard-backups` PVC needs a compatible default StorageClass (or an overlay `storageClassName`); check `kubectl -n flowboard describe pvc flowboard-backups`.
- PVC `Pending`: no compatible default StorageClass or provisioner.
- frontend `502`: Nginx cannot resolve/reach the backend Service; inspect EndpointSlices and NetworkPolicies.
- GET works but browser POST fails: check exact `Origin`, CORS value and the explicit `:30080` port.

### Credential transition for existing installations

Fresh installs need no extra work: the role-init ConfigMap creates the separated roles automatically. An existing pre-`BL-25` volume initialized with `POSTGRES_USER=flowboard_app` has `flowboard_app` (the initdb bootstrap role) as a superuser and skips the init script because `PGDATA` already exists. Prefer a fresh volume under the `BL-33` fresh-install policy. PostgreSQL 19 does not permit demoting the bootstrap superuser, and a session cannot rename its own role, so retaining existing data requires a two-stage rename/create/ownership-transfer transition:

1. Back up and verify first: `./kubernetes/scripts/backup-database.sh /tmp/pre-role-transition.dump`, then stop writers: `kubectl -n flowboard scale deployment/flowboard-backend --replicas=0` and wait until its Pods are gone.
2. As the **current legacy superuser**, create a separate permanent administrator (replace example passwords with your secret-manager values):
   ```bash
   kubectl -n flowboard exec -i statefulset/flowboard-database -- \
     sh -c 'PGPASSWORD="$POSTGRES_PASSWORD" psql --username="$POSTGRES_USER" --dbname="$POSTGRES_DB" --set=ON_ERROR_STOP=1' <<'SQL'
   CREATE ROLE flowboard_admin LOGIN SUPERUSER PASSWORD 'replace-admin-password';
   SQL
   ```
3. Reconnect **as the new `flowboard_admin`** and run the transactional rename/create/ownership transfer. This keeps the old bootstrap role as a disabled `NOLOGIN` `flowboard_bootstrap`, creates the least-privilege `flowboard_app`, transfers all existing `public` tables (and their owned sequences) plus the enum to it, and grants only database `CONNECT` and schema `USAGE, CREATE`:
   ```bash
   kubectl -n flowboard exec -i statefulset/flowboard-database -- \
     sh -c 'psql --username=flowboard_admin --dbname="$POSTGRES_DB" --set=ON_ERROR_STOP=1' <<'SQL'
   BEGIN;
   ALTER ROLE flowboard_app RENAME TO flowboard_bootstrap;
   ALTER ROLE flowboard_bootstrap NOLOGIN;
   CREATE ROLE flowboard_app LOGIN PASSWORD 'replace-app-password'
     NOSUPERUSER NOCREATEDB NOCREATEROLE NOINHERIT NOREPLICATION NOBYPASSRLS;
   DO $$
   DECLARE
     rel record;
     typ record;
   BEGIN
     FOR rel IN
       SELECT n.nspname, c.relname
       FROM pg_class c JOIN pg_namespace n ON n.oid = c.relnamespace
       WHERE n.nspname = 'public' AND c.relkind IN ('r', 'p')
         AND pg_get_userbyid(c.relowner) = 'flowboard_bootstrap'
     LOOP
       EXECUTE format('ALTER TABLE %I.%I OWNER TO flowboard_app', rel.nspname, rel.relname);
     END LOOP;
     FOR typ IN
       SELECT n.nspname, t.typname
       FROM pg_type t JOIN pg_namespace n ON n.oid = t.typnamespace
       WHERE n.nspname = 'public' AND t.typtype IN ('e', 'd', 'c')
         AND pg_get_userbyid(t.typowner) = 'flowboard_bootstrap'
         AND NOT EXISTS (SELECT 1 FROM pg_class c WHERE c.reltype = t.oid)
     LOOP
       EXECUTE format('ALTER TYPE %I.%I OWNER TO flowboard_app', typ.nspname, typ.typname);
     END LOOP;
   END
   $$;
   ALTER DATABASE flowboard OWNER TO flowboard_admin;
   REVOKE ALL ON DATABASE flowboard FROM PUBLIC;
   GRANT CONNECT ON DATABASE flowboard TO flowboard_app;
   REVOKE ALL ON SCHEMA public FROM PUBLIC;
   GRANT USAGE, CREATE ON SCHEMA public TO flowboard_app;
   COMMIT;
   SQL
   ```
   If the legacy Compose role is named `flowboard` instead of `flowboard_app`, substitute that name in the rename/ownership queries; the result must be a login-disabled `flowboard_bootstrap` plus a new least-privilege `flowboard_app` owning the tables/enum.
4. Create `flowboard-database-admin` with the new admin password, update `flowboard-database` (`DB_PASSWORD`) to the new application password, apply the updated manifests, restart the database Pod (`kubectl -n flowboard rollout restart statefulset/flowboard-database`) and wait for it; the existing `PGDATA` skips the init script while the new `POSTGRES_USER=flowboard_admin`/secrets take effect. Then scale the backend to `1`, wait for rollout, verify role attributes with the query in section 4, and run `smoke-test.sh`. The application tables/enum are owned by the new `flowboard_app`, so migrations and CRUD continue unchanged.
5. **Rollback:** restore the previous Secrets (set the application Secret to the password of the new `flowboard_app` role, or reset it through `flowboard_admin` with `ALTER ROLE flowboard_app PASSWORD ...`) and the previous immutable image tags, then restart the Pods. The schema and application code are unchanged and the previous binary works with the least-privilege `flowboard_app`; keep the bootstrap role `flowboard_bootstrap` `NOLOGIN` (PostgreSQL 19 will not let it be demoted or dropped) and never delete the PVC or `PGDATA` as part of a credential rollback. Reverting to a single shared superuser topology requires a fresh volume.

Compose behaves the same way: an existing `.env` with `DB_USER`/`DB_PASSWORD` keeps working against its existing volume because the init script is skipped. For a fresh Compose volume, update `.env` from `.env.example` (`DB_ADMIN_USER=flowboard_admin`, `DB_ADMIN_PASSWORD=...`, `DB_USER=flowboard_app`, `DB_PASSWORD=...`) before the first start. To adopt separated roles on an existing Compose volume, stop the backend, run the same two-stage SQL via `docker compose exec database psql ...`, update `.env`, and recreate only the database and backend containers (`docker compose up -d --force-recreate database backend`) without deleting the `flowboard-data` volume.


### Backup

`kubernetes/scripts/backup-database.sh` streams a custom-format dump from the database Pod into a private (`0600`) `mktemp` file in the destination directory, verifies it with `pg_restore --list` inside the Pod, and only then publishes it with an atomic `mv` in the same directory. On dump failure, verification failure, `SIGINT` or `SIGTERM`, the temporary file is removed and any pre-existing archive at the target path is preserved byte-for-byte. Dumps use `--no-owner --no-privileges` so they restore cleanly across environments with the separated roles.

```bash
./kubernetes/scripts/backup-database.sh /secure/off-node/flowboard-backup-$(date -u +%Y%m%dT%H%M%SZ).dump
ls -lh /secure/off-node/flowboard-backup-*.dump
```

The host does not need PostgreSQL binaries; verification runs inside the `flowboard-database` Pod. An existing archive can also be re-verified before relying on it:

```bash
kubectl -n flowboard exec -i statefulset/flowboard-database -- pg_restore --list \
  < flowboard-backup-YYYYMMDDTHHMMSSZ.dump >/dev/null
```

**Scheduled in-cluster backups (optional):** `kubernetes/base/backup-cronjob.yaml` runs `flowboard-backup` daily at `02:00` UTC (`concurrencyPolicy: Forbid`, `timeZone: Etc/UTC`). Each Job runs as the bootstrap administrator, writes to the 5 GiB `flowboard-backups` `ReadWriteOnce` PVC, verifies the archive with `pg_restore --list`, atomically publishes it, and then prunes archives older than `BACKUP_RETENTION_DAYS=14`. The Job pod is Restricted-PSS compliant, has no service-account token, and the `backup-to-database`/`database-from-backup` NetworkPolicies allow only TCP/5432 to PostgreSQL. To disable or tune it:

```bash
kubectl -n flowboard patch cronjob flowboard-backup -p '{"spec":{"suspend":true}}'   # pause without deleting
kubectl -n flowboard create job --from=cronjob/flowboard-backup flowboard-backup-manual-$(date -u +%s)
```

The backup PVC needs the same default dynamic StorageClass as the database PVC; if you use a non-default class, add `storageClassName` in your overlay to both PVCs. The CronJob is optional—delete it from your overlay (or suspend it) if backups are scheduled externally.

**Off-node retention runbook:** the in-cluster PVC is node-local and does not survive node or namespace loss. Copy archives off-node at least daily (or run `backup-database.sh` from a workstation/timer) and retain e.g. 30 daily archives plus 12 monthly archives on encrypted, access-controlled storage; record `sha256sum` checksums, verify each exported copy with `pg_restore --list`, and rehearse a restore into a disposable PostgreSQL 19 environment/namespace at least quarterly. To stream a PVC archive off-node with a short-lived Restricted-PSS helper Pod:

```yaml
# kubectl -n flowboard apply -f -   (then delete the Pod when finished)
apiVersion: v1
kind: Pod
metadata:
  name: flowboard-backup-export
  labels:
    app.kubernetes.io/name: flowboard-backup
    app.kubernetes.io/component: database-backup-export
    app.kubernetes.io/part-of: flowboard
spec:
  automountServiceAccountToken: false
  restartPolicy: Never
  securityContext:
    runAsNonRoot: true
    runAsUser: 999
    runAsGroup: 999
    fsGroup: 999
    seccompProfile:
      type: RuntimeDefault
  containers:
    - name: export
      image: docker.io/library/postgres:19-alpine@sha256:6b82e2d3451fb17269ec8993e3aaad8e02f8d729c8c207a0a3cb83a3e938b6b8
      command: ["sh", "-c", "sleep 3600"]
      securityContext:
        allowPrivilegeEscalation: false
        privileged: false
        readOnlyRootFilesystem: true
        capabilities:
          drop: ["ALL"]
      volumeMounts:
        - name: backups
          mountPath: /backups
          readOnly: true
  volumes:
    - name: backups
      persistentVolumeClaim:
        claimName: flowboard-backups
```

```bash
kubectl -n flowboard wait --for=condition=Ready pod/flowboard-backup-export --timeout=120s
latest=$(kubectl -n flowboard exec flowboard-backup-export -- sh -c 'ls -1t /backups/flowboard-backup-*.dump | head -1')
(umask 077 && kubectl -n flowboard exec flowboard-backup-export -- cat "$latest" > "./$(basename "$latest")")
kubectl -n flowboard exec -i flowboard-backup-export -- pg_restore --list < "./$(basename "$latest")" >/dev/null
sha256sum "./$(basename "$latest")"
kubectl -n flowboard delete pod flowboard-backup-export
```

The helper Pod intentionally uses the distinct `database-backup-export` component label so default-deny and the backup-to-database NetworkPolicies do not grant it database egress; it only mounts the backups PVC read-only. Never commit `.dump` archives, credentials, or rendered Secret manifests to Git.

### Restore (atomic single-transaction)

Restore is destructive to current database contents. Put the verified archive in a writable directory (the script writes a pre-restore safety backup next to it), stop backend writes first, and **always restore with `--single-transaction --exit-on-error`** so a corrupt or incompatible archive rolls back atomically instead of leaving dropped or partially loaded tables (`AUD-38`). The restore script enforces these guards, verifies the archive, takes a pre-restore safety backup, creates restored objects as `flowboard_app` via `--role`, and confirms the application role can read the restored schema:

```bash
kubectl -n flowboard scale deployment/flowboard-backend --replicas=0
# Confirm no backend Pods remain before continuing.
kubectl -n flowboard get pods -l app.kubernetes.io/name=flowboard-backend

./kubernetes/scripts/restore-database.sh flowboard-backup-YYYYMMDDTHHMMSSZ.dump --confirm

kubectl -n flowboard scale deployment/flowboard-backend --replicas=1
kubectl -n flowboard rollout status deployment/flowboard-backend --timeout=5m
./kubernetes/scripts/smoke-test.sh http://10.15.10.4:30080
```

The script fails closed: it refuses to run if it cannot query `deployment/flowboard-backend`, if `spec.replicas` is non-zero or omitted (defaults to 1), if any backend Pod still exists (including `Pending` migration-init Pods), or if an active `flowboard-backup` Pod may hold database locks. It rejects unreadable/truncated archives before touching data, writes `<archive>.pre-restore-safety-<timestamp>.dump`, and restores (inside the database Pod, authenticating over TCP) with:

```bash
PGPASSWORD="$POSTGRES_PASSWORD" pg_restore --single-transaction --exit-on-error \
  --clean --if-exists --no-owner --no-privileges \
  --role="${FLOWBOARD_APP_USER:-flowboard_app}" \
  --username="$POSTGRES_USER" --dbname="$POSTGRES_DB"
```

`--role` is required so restored tables, the enum and the migrations table stay owned by the non-superuser application role (migrations and CRUD would otherwise fail with admin-owned objects). If you must run the command manually, first verify the archive with `pg_restore --list` exactly as above and keep the same flags. After a deliberate failure, compare row counts/checksums to confirm the transaction rolled back and no partial schema remains.

### Release update

1. Build and test new immutable tags, for example `1.0.5`.
2. Import them into every node or push them to the configured registry.
3. Change both `newTag` values in the LAN overlay.
4. Back up PostgreSQL with `./kubernetes/scripts/backup-database.sh` (verified before publication).
5. Render, server-side dry-run, inspect `kubectl diff`, and apply.
6. Wait for all rollouts and run `smoke-test.sh`.

Base images in the Dockerfiles, Compose database service, Kubernetes database/backup manifests and CI service are pinned by `@sha256` digest (`BL-25`); renovate them deliberately with a tested commit rather than relying on a mutable tag. Application images retain immutable release tags for local node import; when pushing to a registry, pin those image references by digest in the overlay as well.

#### Migrations release Job and PodDisruptionBudget before scaling above one backend replica

The default deployment keeps `flowboard-backend` at `replicas: 1` with `strategy: Recreate` so the `database-migration` init container is the only migration runner. **Before** raising `replicas` above `1` or switching to `RollingUpdate`:

1. Move migrations out of the Deployment into a dedicated per-release **Job** (same immutable backend image, `completions: 1`, `backoffLimit: 0`, `restartPolicy: Never`, Restricted PSS securityContext, `node node_modules/typeorm/cli.js migration:run -d dist/database/data-source.js`, app-role credentials, `activeDeadlineSeconds` bound). Remove the init container from the Deployment in the same release; migrations use the non-superuser `flowboard_app` role.
2. Make the rollout ordered: verified backup → run and await the migration Job (`kubectl -n flowboard wait --for=condition=complete job/flowboard-migrate-<tag> --timeout=10m`) → apply the Deployment rollout → verify `rollout status` and `smoke-test.sh`. Never run migrations concurrently from multiple Pods.
3. Add a **PodDisruptionBudget** for the now multi-replica backend (and frontend), for example:
   ```yaml
   apiVersion: policy/v1
   kind: PodDisruptionBudget
   metadata:
     name: flowboard-backend
   spec:
     minAvailable: 1
     selector:
       matchLabels:
         app.kubernetes.io/name: flowboard-backend
         app.kubernetes.io/component: backend
   ```
   With two or more replicas, `minAvailable: 1` protects availability during node drains; it would block voluntary eviction of the single current replica, so add it together with the replica increase. Also review database connection limits and `backend` resource requests/limits before scaling.
4. Keep migrations backward-compatible with the previous application binary for at least one release so a rollout/rollback window is safe (`BL-07`); otherwise restore the verified pre-upgrade backup atomically using the restore procedure above.

### Rollback

Restore the previous immutable image tags in the overlay and apply again:

```bash
kubectl apply -k kubernetes/overlays/lan-nodeport
kubectl -n flowboard rollout status deployment/flowboard-backend --timeout=5m
kubectl -n flowboard rollout status deployment/flowboard-frontend --timeout=5m
```

Application rollback is safe only when the already-applied database migration remains backward-compatible with the previous application binary (an explicit Wave 1 design requirement for `BL-07`). Otherwise restore the matching verified database backup during a maintenance window using `restore-database.sh` (atomic single-transaction restore). For credential-rollback specifics see [Credential transition for existing installations](#credential-transition-for-existing-installations).

### Non-destructive shutdown and uninstall warning

To stop compute while retaining the namespace and PVC:

```bash
kubectl -n flowboard scale deployment/flowboard-frontend deployment/flowboard-backend --replicas=0
kubectl -n flowboard scale statefulset/flowboard-database --replicas=0
```

Do **not** run `kubectl delete namespace flowboard` or `kubectl delete -k ...` when the database must be retained. Namespace deletion also deletes namespaced PVC objects and can trigger storage reclamation. A full removal requires an off-cluster verified backup and an explicit storage-destruction decision.
