# Flowboard Kubernetes deployment for the local LAN

This deployment targets the existing kubeadm cluster and exposes Flowboard at:

```text
http://10.15.10.4:30080
```

Only the frontend is exposed. Nginx serves React and proxies `/api` to the internal NestJS Service. The backend and PostgreSQL remain `ClusterIP` services and are restricted with NetworkPolicies.

> **Security boundary (`AUD-29`):** Flowboard currently has no authentication or authorization. Every client that can reach the NodePort can create, change, archive, and permanently delete data. Restrict TCP/30080 strictly to the trusted LAN. **Never expose Flowboard to the public internet** until Wave 4's Public-Internet Launch Gate (`BL-42` TLS/Ingress/rate-limiting overlay + `BL-27` OIDC/session AuthN & default-deny RBAC guard, detailed in [`docs/ROADMAP_BACKLOG.md`](docs/ROADMAP_BACKLOG.md)) is deployed and verified.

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

## Included resources

- Restricted Pod Security namespace `flowboard`
- hashed ConfigMap for non-secret runtime configuration
- external Kubernetes Secret reference for the database password
- non-root frontend and backend Deployments
- one-replica PostgreSQL StatefulSet with a 10 GiB `ReadWriteOnce` PVC
- migration init container and separate liveness/readiness probes
- ClusterIP Services for backend and database
- NodePort Service for the frontend in the LAN overlay
- resource requests/limits, read-only root filesystems and dropped capabilities
- default-deny NetworkPolicies plus only the required DNS and application flows
- external-route smoke test and PostgreSQL backup script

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

## Upgrade boundary & legacy `kanban` PVC caveat

The commands below describe the pinned `1.0.4` configuration. Never rebuild an existing release tag from changed sources; select a new immutable tag (e.g., `1.0.5`) and update every image reference together before publishing. See [`docs/ROADMAP_BACKLOG.md`](docs/ROADMAP_BACKLOG.md) for outstanding `P0` release gates.

**Critical upgrade warning (`AUD-28`, `AUD-38`):**

1. Kubernetes `StatefulSet` `selector` and `volumeClaimTemplates` are immutable—applying renamed `flowboard-database` manifests alongside an older `kanban-database` PVC provisions a **new blank PVC** unless data is explicitly backed up and restored.
2. Rebinding an already-initialized `PGDATA` volume into `postgres:19-alpine` with changed `DB_NAME=flowboard` / `DB_USER=flowboard_app` causes the Postgres container entrypoint to **skip `initdb` and skip creating the new user/database** (and existing PostgreSQL 17 data directories are not reusable on PostgreSQL 19 without `pg_dump` → fresh-PVC `pg_restore`), while `pg_isready` still reports the Pod `Ready`—stranding `flowboard-backend`'s migration init container in `Init:CrashLoopBackOff`. Preserve legacy ConfigMap/Secret credentials or perform a verified `pg_dump` → fresh-PVC `pg_restore` migration rehearsed in `BL-33`.
3. Note also that binding `POSTGRES_USER` directly to `DB_USER` (`flowboard_app`) currently grants `flowboard_app` PostgreSQL superuser privileges (`rolsuper=true`); `BL-25` tracks separating the bootstrap admin secret from a least-privilege `NOSUPERUSER NOBYPASSRLS` application role.

## 1. Build immutable application images

Run from the repository root. The exact image names and tags must match the overlay.

Using Podman:

```bash
podman build -t localhost/digitanalogik/flowboard-backend:1.0.4 ./backend
podman build -t localhost/digitanalogik/flowboard-frontend:1.0.4 ./frontend
podman save --format docker-archive --multi-image-archive \
  -o /tmp/flowboard-images-1.0.4.tar \
  localhost/digitanalogik/flowboard-backend:1.0.4 \
  localhost/digitanalogik/flowboard-frontend:1.0.4
```

Docker can be used equivalently:

```bash
docker build -t localhost/digitanalogik/flowboard-backend:1.0.4 ./backend
docker build -t localhost/digitanalogik/flowboard-frontend:1.0.4 ./frontend
docker save -o /tmp/flowboard-images-1.0.4.tar \
  localhost/digitanalogik/flowboard-backend:1.0.4 \
  localhost/digitanalogik/flowboard-frontend:1.0.4
```

Import the archive on **every schedulable node**. For the current single-node containerd setup:

```bash
sudo ctr -n k8s.io images import /tmp/flowboard-images-1.0.4.tar
sudo ctr -n k8s.io images list | grep -E 'flowboard-(backend|frontend).*1.0.4'
```

The manifests use `imagePullPolicy: IfNotPresent`. `localhost/digitanalogik` is the requested application image prefix; building a tag does not create or start a registry. Import these exact names into each node as above, or push them to a registry actually reachable by the node. Never replace the contents of tag `1.0.4`; build a new tag for each release. In a multi-node setup, prefer a node-reachable private registry and change `newName`/`newTag` in `kubernetes/overlays/lan-nodeport/kustomization.yaml`.

## 2. Create the namespace and database Secret

The Secret is intentionally absent from source control and rendered manifests.

```bash
kubectl apply -f kubernetes/base/namespace.yaml
read -rsp "Flowboard PostgreSQL password: " FLOWBOARD_DB_PASSWORD; echo
kubectl -n flowboard create secret generic flowboard-database \
  --from-literal=DB_PASSWORD="$FLOWBOARD_DB_PASSWORD" \
  --dry-run=client -o yaml | kubectl apply -f -
unset FLOWBOARD_DB_PASSWORD
```

For long-lived production use, prefer an external secret manager or encrypted Secret workflow. A Kubernetes Secret is base64-encoded, not intrinsically encrypted in etcd.

## 3. Render and validate before applying

```bash
kubectl kustomize kubernetes/overlays/lan-nodeport > /tmp/flowboard-lan.yaml
kubectl apply --dry-run=server -f /tmp/flowboard-lan.yaml
kubectl diff -k kubernetes/overlays/lan-nodeport || true
```

Review the rendered image names, NodePort, CORS origin, PVC size, resource limits and namespace. The generated ConfigMap name contains a content hash, so a configuration change automatically changes the Pod template and triggers a rollout.

## 4. Deploy and wait for the complete path

```bash
kubectl apply -k kubernetes/overlays/lan-nodeport

kubectl -n flowboard rollout status statefulset/flowboard-database --timeout=5m
kubectl -n flowboard rollout status deployment/flowboard-backend --timeout=5m
kubectl -n flowboard rollout status deployment/flowboard-frontend --timeout=5m

kubectl -n flowboard get pods,svc,pvc
kubectl -n flowboard get endpointslices
```

The backend Pod waits for PostgreSQL, executes committed TypeORM migrations once in its init container, and then starts the API. `strategy: Recreate` and one backend replica prevent concurrent migration runners during an update.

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
- backend init container retries: PostgreSQL is not ready, the Secret is missing, legacy `PGDATA` lacks the configured `DB_USER`/`DB_NAME`, or NetworkPolicy/DNS/storage is failing.
- PVC `Pending`: no compatible default StorageClass or provisioner.
- frontend `502`: Nginx cannot resolve/reach the backend Service; inspect EndpointSlices and NetworkPolicies.
- GET works but browser POST fails: check exact `Origin`, CORS value and the explicit `:30080` port.

### Backup

Create a restrictive-permission custom-format PostgreSQL dump before upgrades or destructive administration (and verify archive readability via `pg_restore --list` before relying on it; `BL-25` hardens atomic temp-file writes):

```bash
./kubernetes/scripts/backup-database.sh
pg_restore --list flowboard-backup-*.dump >/dev/null
ls -lh flowboard-backup-*.dump
```

Copy backups off the Kubernetes node and periodically rehearse restoration in a disposable namespace/database.

### Restore (atomic single-transaction)

Restore is destructive to current database contents. Verify the target cluster, stop backend writes first, take a pre-restore safety backup, and **always pass `--single-transaction --exit-on-error`** so a corrupt or incompatible archive rolls back cleanly instead of dropping live tables (`AUD-38`):

```bash
kubectl -n flowboard scale deployment/flowboard-backend --replicas=0
./kubernetes/scripts/backup-database.sh pre-restore-safety.dump
pg_restore --list flowboard-backup-YYYYMMDDTHHMMSSZ.dump >/dev/null

kubectl -n flowboard exec -i statefulset/flowboard-database -- sh -c \
  'PGPASSWORD="$POSTGRES_PASSWORD" pg_restore --single-transaction --exit-on-error --username="$POSTGRES_USER" --dbname="$POSTGRES_DB" --clean --if-exists --no-owner' \
  < flowboard-backup-YYYYMMDDTHHMMSSZ.dump

kubectl -n flowboard scale deployment/flowboard-backend --replicas=1
kubectl -n flowboard rollout status deployment/flowboard-backend --timeout=5m
```

### Release update

1. Build and test new immutable tags, for example `1.0.4`.
2. Import them into every node or push them to the configured registry.
3. Change both `newTag` values in the LAN overlay.
4. Back up PostgreSQL and verify the archive with `pg_restore --list`.
5. Render, server-side dry-run, inspect `kubectl diff`, and apply.
6. Wait for all rollouts and run `smoke-test.sh`.

Do not scale the backend beyond one replica while migrations are Pod init containers. Move migrations to a separately coordinated release Job before horizontally scaling it.

### Rollback

Restore the previous immutable image tags in the overlay and apply again:

```bash
kubectl apply -k kubernetes/overlays/lan-nodeport
kubectl -n flowboard rollout status deployment/flowboard-backend --timeout=5m
kubectl -n flowboard rollout status deployment/flowboard-frontend --timeout=5m
```

Application rollback is safe only when the already-applied database migration remains backward-compatible with the previous application binary (an explicit Wave 1 design requirement for `BL-07`). Otherwise restore the matching verified database backup during a maintenance window using the atomic single-transaction command above.

### Non-destructive shutdown and uninstall warning

To stop compute while retaining the namespace and PVC:

```bash
kubectl -n flowboard scale deployment/flowboard-frontend deployment/flowboard-backend --replicas=0
kubectl -n flowboard scale statefulset/flowboard-database --replicas=0
```

Do **not** run `kubectl delete namespace flowboard` or `kubectl delete -k ...` when the database must be retained. Namespace deletion also deletes namespaced PVC objects and can trigger storage reclamation. A full removal requires an off-cluster verified backup and an explicit storage-destruction decision.
