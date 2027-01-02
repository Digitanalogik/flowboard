# Kubernetes runbook

Deploys Flowboard to the local kubeadm cluster and serves it on the LAN at `http://10.15.10.4:30080`.

> **For a trusted network only.** The LAN overlay has no sign-in: everyone who can reach port 30080 can read, change and delete everything. Do not expose either overlay to the internet until [`BL-27`](docs/backlog/BL-27.md) is closed.

- **Install:** [before you start](#before-you-start), [build](#1-build-the-images), [secrets](#2-create-the-secrets), [check](#3-check-before-applying), [deploy](#4-deploy), [restrict and test](#5-restrict-and-test-access)
- **Operate:** [troubleshoot](#troubleshooting), [back up](#backup), [restore](#restore), [release](#release-a-new-version), [roll back](#roll-back), [stop](#stop-without-losing-data)
- **Configure:** [sign-in](#sign-in), [proxy trust and limits](#proxy-trust-and-application-limits), [database TLS](#database-tls-posture), [scaling](#scaling-the-backend)
- **Staging:** [public ingress overlay](#public-ingress-overlay)

## How it fits together

| Part | Address | Reachable from |
| --- | --- | --- |
| Browser | `http://10.15.10.4:30080` | The LAN |
| Frontend (Nginx) | NodePort `30080` to port `3000` | The LAN |
| Backend | `backend:8080` | The frontend only |
| PostgreSQL | `database:5432` | The backend and the backup job only |

If the node's address or port changes, change `CORS_ORIGINS` in the LAN overlay with it. If people open the board by a host name, add that address as well, after a comma. The backend answers under no other name.

Everything runs as a non-root user with a read-only file system, and network policies deny all other traffic. The database has two roles: the administrator `flowboard_admin` for setup, backup and restore, and `flowboard_app` without admin rights for the backend and its migrations.

## Before you start

```bash
kubectl config current-context
kubectl get nodes -o wide
kubectl get storageclass
kubectl -n kube-system get pods -l k8s-app=kube-dns
```

You need:

- Kubernetes 1.27 or newer
- a default StorageClass, or `storageClassName` added to both volume claims (10 GiB for the database, 5 GiB for backups). Decide before the first install, because changing it later means moving the data
- a network plugin that enforces NetworkPolicy
- a free NodePort `30080`

Flowboard installs only into an empty database volume, because PostgreSQL creates the two roles on its first start.

## Install

### 1. Build the images

Build from a clean checkout of the release tag. Never build changed code under a tag that already exists.

```bash
TAG=1.0.9
docker build -t localhost/digitanalogik/flowboard-backend:$TAG ./backend
docker build -t localhost/digitanalogik/flowboard-frontend:$TAG ./frontend
docker save -o /tmp/flowboard-images-$TAG.tar \
  localhost/digitanalogik/flowboard-backend:$TAG \
  localhost/digitanalogik/flowboard-frontend:$TAG
```

Podman works the same way, with `podman save --format docker-archive --multi-image-archive`.

Import the archive on **every node**:

```bash
sudo ctr -n k8s.io images import /tmp/flowboard-images-$TAG.tar
sudo ctr -n k8s.io images list | grep flowboard
```

The `localhost/digitanalogik` prefix is only a name, not a registry. With several nodes, a registry they can all reach is easier: push the images there and change `newName` in the overlay.

### 2. Create the secrets

The two passwords must be different and not empty. They are never stored in Git.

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

Kubernetes stores secrets encoded, not encrypted. For long-lived use, prefer an external secret manager.

### 3. Check before applying

```bash
kubectl kustomize kubernetes/overlays/lan-nodeport > /tmp/flowboard-lan.yaml
./kubernetes/scripts/validate-manifests.sh
kubectl apply --dry-run=server -f /tmp/flowboard-lan.yaml
kubectl diff -k kubernetes/overlays/lan-nodeport || true
```

`validate-manifests.sh` needs `kubectl`, `python3` and PyYAML. Look at the image tags, the port, `CORS_ORIGINS`, and the volume sizes in the result.

### 4. Deploy

```bash
kubectl apply -k kubernetes/overlays/lan-nodeport

kubectl -n flowboard rollout status statefulset/flowboard-database --timeout=5m
kubectl -n flowboard rollout status deployment/flowboard-backend --timeout=5m
kubectl -n flowboard rollout status deployment/flowboard-frontend --timeout=5m

kubectl -n flowboard get pods,svc,pvc
```

The backend pod waits for PostgreSQL, runs the migrations in its init container, and then starts. Applying a changed setting restarts it. After a first install, check that the application role has no admin rights:

```bash
kubectl -n flowboard exec statefulset/flowboard-database -- sh -c \
  'PGPASSWORD="$POSTGRES_PASSWORD" psql --username="$POSTGRES_USER" --dbname="$POSTGRES_DB" \
  --command="SELECT rolname, rolsuper, rolbypassrls, rolcreatedb, rolcreaterole, rolreplication FROM pg_roles ORDER BY rolname"'
```

Every column after `rolname` must be `f` for `flowboard_app`.

### 5. Restrict and test access

Allow only your own subnet. With UFW:

```bash
sudo ufw allow from <LAN_CIDR> to any port 30080 proto tcp comment 'Flowboard trusted LAN'
sudo ufw status numbered
```

Cluster traffic can bypass host firewall rules, so try the port both from an allowed computer and from a network that should be refused.

Then run the smoke test from a computer on the LAN with `curl` and `jq`. It creates a few records and deletes them again.

```bash
./kubernetes/scripts/smoke-test.sh http://10.15.10.4:30080
```

The address must be listed in `CORS_ORIGINS`.

## Operate

### Troubleshooting

Follow a request from the outside in:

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

| Symptom | Likely cause |
| --- | --- |
| `ImagePullBackOff` | The image was not imported on that node, or its name or tag differs |
| `CreateContainerConfigError` | One of the two secrets is missing |
| The init container keeps retrying | PostgreSQL is not ready, a secret is wrong, or DNS, storage or a network policy is failing |
| The database log says that the role setup failed | A password is empty, or a role name is reserved or already exists. Fix the secrets and start with an empty volume |
| A volume claim stays `Pending` | No matching StorageClass. This also keeps the backup job `Pending` |
| `502` from the frontend | Nginx cannot reach the backend. Check the endpoint slices and network policies |
| The board says that it is not set up for this address | It was opened by a host name that `CORS_ORIGINS` does not list. In the backend log, the `errorCode` is `UNKNOWN_HOST` |
| Reading works, but saving says that changes from this address are not accepted | A proxy in front changes the `Host` header, and `CORS_ORIGINS` does not list the address in the browser, including the port. In the backend log, the `errorCode` is `UNKNOWN_ORIGIN` |
| The sign-in page says that an account has no access | It matches no role, and its email is on no list or not verified. In the backend log, `auth.login_denied` gives the reason |
| `restore-database.sh` refuses to run | Backend pods or a backup job still exist. See [restore](#restore) |

### Backup

```bash
./kubernetes/scripts/backup-database.sh /secure/off-node/flowboard-backup-$(date -u +%Y%m%dT%H%M%SZ).dump
```

The script checks the archive before publishing it, and a failed run leaves older archives alone. You need no PostgreSQL tools on your computer. Check an older archive again before you rely on it:

```bash
kubectl -n flowboard exec -i statefulset/flowboard-database -- pg_restore --list \
  < flowboard-backup-YYYYMMDDTHHMMSSZ.dump >/dev/null
```

**Every night** at 02:00 UTC the `flowboard-backup` job also writes an archive to the `flowboard-backups` volume and keeps 14 days of them.

```bash
# Pause it
kubectl -n flowboard patch cronjob flowboard-backup -p '{"spec":{"suspend":true}}'
# Run it now
kubectl -n flowboard create job --from=cronjob/flowboard-backup flowboard-backup-manual-$(date -u +%s)
```

**That volume is lost with the node.** Copy an archive to encrypted storage elsewhere every day, for example 30 daily and 12 monthly copies, and practise a restore every three months. To copy the newest archive out of the cluster, save this pod as `backup-export.yaml`:

```yaml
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

Then copy, check and clean up:

```bash
kubectl -n flowboard apply -f backup-export.yaml
kubectl -n flowboard wait --for=condition=Ready pod/flowboard-backup-export --timeout=120s
latest=$(kubectl -n flowboard exec flowboard-backup-export -- sh -c 'ls -1t /backups/flowboard-backup-*.dump | head -1')
(umask 077 && kubectl -n flowboard exec flowboard-backup-export -- cat "$latest" > "./$(basename "$latest")")
kubectl -n flowboard exec -i flowboard-backup-export -- pg_restore --list < "./$(basename "$latest")" >/dev/null
sha256sum "./$(basename "$latest")"
kubectl -n flowboard delete pod flowboard-backup-export
```

Keep the `database-backup-export` label. It is what stops this pod from reaching the database.

### Restore

**A restore replaces everything in the database, and only into a clean target database.** `--clean` drops only objects listed in the archive, so objects a newer schema added would survive. Use a fresh database or volume. Put the archive in a folder you can write to, stop the backend, and check that its pods are gone:

```bash
kubectl -n flowboard scale deployment/flowboard-backend --replicas=0
kubectl -n flowboard get pods -l app.kubernetes.io/name=flowboard-backend

./kubernetes/scripts/restore-database.sh flowboard-backup-YYYYMMDDTHHMMSSZ.dump --confirm

kubectl -n flowboard scale deployment/flowboard-backend --replicas=1
kubectl -n flowboard rollout status deployment/flowboard-backend --timeout=5m
./kubernetes/scripts/smoke-test.sh http://10.15.10.4:30080
```

The script checks the archive, saves the current data as `<archive>.pre-restore-safety-<timestamp>.dump`, and restores in one transaction, so a failed restore changes nothing. It refuses to start while a backend pod or a backup job exists, or when it cannot tell.

If you ever restore by hand inside the database pod, check the archive first and keep all of these flags. Without `--role`, the application cannot use the restored tables.

```bash
PGPASSWORD="$POSTGRES_PASSWORD" pg_restore --single-transaction --exit-on-error \
  --clean --if-exists --no-owner --no-privileges \
  --role="${FLOWBOARD_APP_USER:-flowboard_app}" \
  --username="$POSTGRES_USER" --dbname="$POSTGRES_DB"
```

### Release a new version

Version numbers follow the release themes in the [roadmap](docs/ROADMAP_BACKLOG.md), not semantic versioning. The maintainer keeps the steps small while Flowboard is an early prototype: 1.0.6 added sign-in, and 1.0.7 changed whom it lets in. So read the changelog before every upgrade.

Prepare the release in a pull request:

1. Change the version everywhere it is pinned: both `package.json` files and their lockfiles, `compose.yaml`, both deployments in `kubernetes/base`, `newTag` in both overlays, `README.md`, and `TAG` in this file.
2. Describe the changes in `CHANGELOG.md`.
3. Run `node scripts/check-doc-facts.mjs --write` and `node scripts/check-doc-facts.mjs --write-release`. Then `make docs-check` names any version you missed.
4. Try the candidate: the integration tests, `make e2e`, and the [container check](docs/KNOWLEDGE_MAP.md#container-check), which starts from an empty database. There is no previous-release compatibility proof until the first official external release: migrations stay squashed to a single baseline, so take a backup before upgrading and restore into a clean database if you must go back.
5. Hand it over for [review](docs/REVIEW.md), and merge it.
6. Wait until CI on `main` is green, and only then create the tag and the GitHub release. A tag can never be changed.

Then deploy it:

1. Build and import the new images ([step 1](#1-build-the-images)).
2. Take a [backup](#backup).
3. [Check](#3-check-before-applying), [deploy](#4-deploy), and run the smoke test.

Base images are pinned by digest. Update them in a pull request of their own.

### Roll back

Set the previous image tags in the overlay and apply it again:

```bash
kubectl apply -k kubernetes/overlays/lan-nodeport
kubectl -n flowboard rollout status deployment/flowboard-backend --timeout=5m
kubectl -n flowboard rollout status deployment/flowboard-frontend --timeout=5m
```

Until the first official external release, an older prototype image is not guaranteed to run on a newer schema. Take a backup before upgrading, and if you roll back, [restore](#restore) that backup into a clean database (a fresh volume), not onto the upgraded one.

### Stop without losing data

```bash
kubectl -n flowboard scale deployment/flowboard-frontend deployment/flowboard-backend --replicas=0
kubectl -n flowboard scale statefulset/flowboard-database --replicas=0
```

**Never delete the `flowboard` namespace, and never run `kubectl delete -k`, if you want to keep the data.** Both remove the volumes.

## Configure

### Sign-in

The LAN overlay runs with `AUTH_MODE=disabled_trusted_lan`. To require sign-in there, work in a private copy of the overlay:

1. Set `AUTH_MODE=enforced`, `OIDC_ISSUER`, `OIDC_CLIENT_ID`, `OIDC_REDIRECT_URI`, and the role or email mapping. [`.env.example`](.env.example) explains the values.
2. Set `AUTH_COOKIE_SECURE=true` if TLS ends in front of the NodePort.
3. If the provider has a public address, add the `kubernetes/components/oidc-egress` component. It allows outbound HTTPS to public addresses. A provider with only a private address needs its own range added in a copy of that component.
4. If the provider gave you a client secret, store it:

```bash
read -rsp "OIDC client secret: " FLOWBOARD_OIDC_CLIENT_SECRET; echo
kubectl -n flowboard create secret generic flowboard-oidc \
  --from-literal=OIDC_CLIENT_SECRET="$FLOWBOARD_OIDC_CLIENT_SECRET" \
  --dry-run=client -o yaml | kubectl apply -f -
unset FLOWBOARD_OIDC_CLIENT_SECRET
```

5. Check that a request without a session is refused: `curl -si http://10.15.10.4:30080/api/tasks` must answer `401`.
6. Sign in with an account that has no role and is on no list. The page must say that it has no access.

**Images up to 1.0.6 fail step 6.** They ignore `OIDC_UNMAPPED_ACCESS` and let every account the provider accepts read the whole board. With a provider such as Google, that is anyone. Use a newer image, or restrict the accounts at the provider.

**To remove somebody,** take their email off the list and apply the overlay. That signs everyone out and restarts the backend and the database, which share one ConfigMap, so expect a short interruption. Adding somebody does the same. If their role comes from the provider, remove it there, and then run `kubectl -n flowboard rollout restart deployment/flowboard-backend`. Otherwise an open session keeps its role until it expires.

### Proxy trust and application limits

Rate limits count per client address, so the backend must know which proxies it may believe. A wrong `TRUST_PROXY` lets a client invent its address. The value is read at startup:

| Path to the backend | `TRUST_PROXY` |
| --- | --- |
| Direct, for debugging | `false`, or unset |
| Through the frontend's Nginx, also in Compose | `1` |
| Through an ingress and then Nginx | `2` |

For paths of varying length, list the proxies' addresses or ranges instead. Never list a client network. See [Express behind proxies](https://expressjs.com/en/guide/behind-proxies/).

The LAN overlay leaves it unset, so **all LAN users share one allowance**. To count them separately, set `1` in a private copy. A NodePort may still hide the real address unless `externalTrafficPolicy` is `Local`.

| Requests | Limit | Setting |
| --- | --- | --- |
| Reading, including the API docs | 300 a minute | `THROTTLE_READ_LIMIT`, `THROTTLE_READ_TTL_SEC` |
| Writing | 120 a minute | `THROTTLE_WRITE_LIMIT`, `THROTTLE_WRITE_TTL_SEC` |
| Signing in, `/api/auth/*` except `session` | 30 a minute | `THROTTLE_AUTH_LIMIT`, `THROTTLE_AUTH_TTL_SEC` |

Going over gives `429` with `Retry-After`. The live and ready probes are never limited. The counters are in memory, so a restart clears them.

### Database TLS posture

Traffic to the database is not encrypted by default. Network policies limit who can reach it. To encrypt it, set these in the backend's ConfigMap:

| Variable | Effect |
| --- | --- |
| `DB_SSL` | Only the literal `true` turns TLS on. The server's certificate is then verified |
| `DB_SSL_CA` | Path to the CA file inside the pod. The backend does not start if the file is missing |
| `DB_SSL_REJECT_UNAUTHORIZED` | The literal `false` skips verification. Only for a local test server with its own certificate |

The certificate must be valid for the name `database`, and the CA must be mounted into the backend pod, also for its init container. Backups do not read these variables. For them, set `PGSSLMODE=verify-full` and `PGSSLROOTCERT` in the backup job.

### Scaling the backend

Keep `flowboard-backend` at one replica with `strategy: Recreate`. Its init container runs the migrations, and sessions and rate limits live in its memory. Before adding replicas:

1. Move sessions and rate limits to shared storage.
2. Move the migrations to a Job that runs once per release, as `flowboard_app`, with `backoffLimit: 0` and a deadline. Remove the init container in the same release.
3. Roll out in this order: backup, migration Job, wait for it, deployment, smoke test.
4. Add a PodDisruptionBudget with `minAvailable: 1`, together with the second replica. With one replica it would block draining the node.
5. Check the database's connection limit.

## Public ingress overlay

**For a firewalled, disposable staging cluster only.** `kubernetes/overlays/public-ingress` puts an ingress with TLS in front of the frontend instead of the NodePort. It enforces sign-in and refuses to start without secure cookies. [`BL-77`](docs/backlog/BL-77.md) builds such a cluster on AWS, and [`BL-27`](docs/backlog/BL-27.md) is the audit that runs on it.

### What the cluster must provide

This repository installs none of these:

- An ingress controller with the class `nginx` in its own `ingress-nginx` namespace. If the namespace has another name, change the label in the overlay's network policy patch. Its pods can reach the frontend, so let only trusted operators change it. The [community ingress-nginx project is retired](https://kubernetes.io/blog/2025/11/11/ingress-nginx-retirement/), so use a maintained compatible one. The overlay asks it for at most 600 requests a minute per client and 256 kB bodies. Measure the real burst, because controllers read `limit-burst-size` differently.
- cert-manager with a ready ClusterIssuer for the private DNS name.
- A firewall that opens ports 80 and 443 only to the staging network.

Set on the controller, because the ingress annotations cannot guarantee them:

- `ssl-protocols: "TLSv1.3"`, `hsts: "true"`, `hsts-max-age: "31536000"`
- `limit-req-status-code: "429"`. The default is 503.
- `use-forwarded-headers: "false"`, so a client cannot choose its own address

### Deploy to staging

Work in a private copy, so real names never reach Git:

```bash
kubectl config current-context
kubectl get ingressclass nginx
kubectl get clusterissuer
./kubernetes/scripts/validate-manifests.sh
stage=$(mktemp -d)
cp -R kubernetes/base "$stage/base"
cp -R kubernetes/components "$stage/components"
mkdir "$stage/overlays"
overlay="$stage/overlays/public-ingress"
cp -R kubernetes/overlays/public-ingress "$overlay"
```

In the copy, set:

- the DNS name in both host fields, `CORS_ORIGINS` and `OIDC_REDIRECT_URI`
- `OIDC_ISSUER`, `OIDC_CLIENT_ID`, and the role or email mapping
- your issuer in place of `flowboard-staging-issuer`
- both image tags to the `dev-<sha>` build under review
- `THROTTLE_READ_LIMIT=5`, so the limit is quick to test

Create new [secrets](#2-create-the-secrets) for staging, never copies of the real ones. Then:

```bash
kubectl kustomize "$overlay"
kubectl apply --dry-run=server -k "$overlay"
kubectl apply -k "$overlay"
kubectl -n flowboard rollout status deployment/flowboard-backend
kubectl -n flowboard rollout status deployment/flowboard-frontend
kubectl -n flowboard wait --for=condition=Ready certificate/flowboard-public-tls --timeout=5m
```

### Verify staging

Set `HOST` to the DNS name, and use a client that trusts the staging CA. Save the full output for issue 24, with test data only.

**TLS.** Expect a redirect that keeps the path, HSTS with `max-age=31536000`, a working TLS 1.3 connection, and a protocol error for TLS 1.2. A certificate error or a timeout proves nothing about the version.

```bash
curl -I "http://$HOST/archive"
curl -I "https://$HOST/"
openssl s_client -connect "$HOST:443" -servername "$HOST" -verify_return_error -brief -tls1_3 </dev/null
openssl s_client -connect "$HOST:443" -servername "$HOST" -brief -tls1_2 </dev/null
```

**Sign-in.** All three must answer `401`. Test the last two with `ENABLE_SWAGGER=true`, because otherwise they answer `404`. A `200` means that the images are too old to know `AUTH_MODE`.

```bash
curl -si "https://$HOST/api/tasks"
curl -si "https://$HOST/api/docs"
curl -si "https://$HOST/api/docs-json"
```

Then sign in with an account that has no role and is on no list. The page must say that it has no access. If the board opens, the image ignores `OIDC_UNMAPPED_ACCESS`.

**Application limit.** Wait a minute for fresh counters. Expect five `401` and then `429`, even though every request claims another address. The probes must still answer `200`, and a second computer must still get `401`.

```bash
for i in 1 2 3 4 5 6; do
  curl -si -H "X-Forwarded-For: 192.0.2.$i, 198.51.100.$i" "https://$HOST/api/health"
done
for probe in live ready; do curl -si "https://$HOST/api/health/$probe"; done
kubectl -n flowboard logs deployment/flowboard-backend --since=2m
```

**Ingress limit.** Lower `limit-rpm` and `limit-burst-size` to `5` on the staging ingress, with one controller replica. Expect `429` from the ingress with no matching request in the backend log, while the direct probes stay at `200`.

```bash
# In another terminal
kubectl -n flowboard port-forward deployment/flowboard-backend 8180:8080
# Here
for i in $(seq 1 12); do
  curl -sSI "https://$HOST/"
  curl -si http://127.0.0.1:8180/api/health/live
  curl -si http://127.0.0.1:8180/api/health/ready
done
```

**Network policy.** A pod in an unrelated namespace must not reach the frontend service.

Afterwards, remove the ingress first and then the whole staging cluster with its volumes. To move back to the LAN overlay instead, remove the ingress before switching, and change the backend's proxy and limit settings together with its image.
