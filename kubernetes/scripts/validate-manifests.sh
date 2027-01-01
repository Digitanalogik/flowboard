#!/usr/bin/env bash
# BL-25: static validation of rendered Kubernetes manifests, Restricted PSS,
# NetworkPolicy isolation, backup scheduling/storage, and image digest pins.
set -euo pipefail

repo_root="$(cd -- "$(dirname -- "${BASH_SOURCE[0]}")/../.." && pwd -P)"
KUBECTL_BIN="${KUBECTL:-kubectl}"

for tool in "$KUBECTL_BIN" python3; do
  if ! command -v "$tool" >/dev/null 2>&1; then
    echo "Required command is missing: $tool" >&2
    exit 1
  fi
done
if ! python3 -c 'import yaml' >/dev/null 2>&1; then
  echo "Python PyYAML is required to validate the rendered manifests" >&2
  exit 1
fi

tmpdir="$(mktemp -d)"
trap 'rm -rf "$tmpdir"' EXIT

"$KUBECTL_BIN" kustomize "$repo_root/kubernetes/base" > "$tmpdir/base.yaml"
"$KUBECTL_BIN" kustomize "$repo_root/kubernetes/overlays/lan-nodeport" > "$tmpdir/lan.yaml"
"$KUBECTL_BIN" kustomize "$repo_root/kubernetes/overlays/public-ingress" > "$tmpdir/public.yaml"

python3 - "$tmpdir/base.yaml" "$tmpdir/lan.yaml" "$tmpdir/public.yaml" "$repo_root" <<'PY'
import json
import pathlib
import re
import sys

import yaml

base_path, overlay_path, public_path, repo_root = sys.argv[1:]
DIGEST_RE = re.compile(r'@sha256:[0-9a-f]{64}$')
APP_IMAGE_PREFIX = 'localhost/digitanalogik/flowboard-'
BACKEND_SELECTOR = {'matchLabels': {
    'app.kubernetes.io/name': 'flowboard-backend',
    'app.kubernetes.io/component': 'backend',
}}
FRONTEND_SELECTOR = {'matchLabels': {
    'app.kubernetes.io/name': 'flowboard-frontend',
    'app.kubernetes.io/component': 'frontend',
}}
DATABASE_SELECTOR = {'matchLabels': {
    'app.kubernetes.io/name': 'flowboard-database',
    'app.kubernetes.io/component': 'database',
}}
BACKUP_SELECTOR = {'matchLabels': {
    'app.kubernetes.io/name': 'flowboard-backup',
    'app.kubernetes.io/component': 'database-backup',
}}
# BL-53: DNS is granted by allow-dns-egress; OIDC egress is limited to
# TCP/443 toward public addresses, never private, loopback, link-local,
# carrier-NAT or cluster ranges.
OIDC_EGRESS_RULES = [
    {
        'to': [{
            'ipBlock': {
                'cidr': '0.0.0.0/0',
                'except': ['10.0.0.0/8', '100.64.0.0/10', '127.0.0.0/8',
                           '169.254.0.0/16', '172.16.0.0/12', '192.168.0.0/16'],
            },
        }],
        'ports': [{'protocol': 'TCP', 'port': 443}],
    },
    {
        'to': [{
            'ipBlock': {
                'cidr': '::/0',
                'except': ['fc00::/7', 'fe80::/10', '::1/128'],
            },
        }],
        'ports': [{'protocol': 'TCP', 'port': 443}],
    },
]
# Exact expected specs for every Egress NetworkPolicy. Whole-spec comparison
# catches extra allow-all policies and broadened pod selectors that a
# per-policy name check would miss.
EXPECTED_EGRESS_SPECS = {
    'allow-dns-egress': {
        'podSelector': {},
        'policyTypes': ['Egress'],
        'egress': [{
            'to': [{
                'namespaceSelector': {'matchLabels': {'kubernetes.io/metadata.name': 'kube-system'}},
                'podSelector': {'matchLabels': {'k8s-app': 'kube-dns'}},
            }],
            'ports': [{'protocol': 'UDP', 'port': 53}, {'protocol': 'TCP', 'port': 53}],
        }],
    },
    'frontend-to-backend': {
        'podSelector': FRONTEND_SELECTOR,
        'policyTypes': ['Egress'],
        'egress': [{
            'to': [{'podSelector': BACKEND_SELECTOR}],
            'ports': [{'protocol': 'TCP', 'port': 8080}],
        }],
    },
    'backend-to-database': {
        'podSelector': BACKEND_SELECTOR,
        'policyTypes': ['Egress'],
        'egress': [{
            'to': [{'podSelector': DATABASE_SELECTOR}],
            'ports': [{'protocol': 'TCP', 'port': 5432}],
        }],
    },
    'backend-to-oidc': {
        'podSelector': BACKEND_SELECTOR,
        'policyTypes': ['Egress'],
        'egress': OIDC_EGRESS_RULES,
    },
    'backup-to-database': {
        'podSelector': BACKUP_SELECTOR,
        'policyTypes': ['Egress'],
        'egress': [{
            'to': [{'podSelector': DATABASE_SELECTOR}],
            'ports': [{'protocol': 'TCP', 'port': 5432}],
        }],
    },
}
errors = []


def fail(message):
    errors.append(message)


def load_docs(path):
    with open(path, encoding='utf-8') as handle:
        return [doc for doc in yaml.safe_load_all(handle) if doc]


def pod_spec_for(doc):
    kind = doc.get('kind')
    if kind in ('Deployment', 'StatefulSet'):
        return doc['spec']['template']['spec']
    if kind == 'CronJob':
        return doc['spec']['jobTemplate']['spec']['template']['spec']
    return None


def check_image(where, image):
    if not isinstance(image, str) or not image:
        fail(f'{where}: missing image')
        return
    if image.startswith(APP_IMAGE_PREFIX):
        if image.endswith(':latest') or ':latest@' in image:
            fail(f'{where}: app image must not use the mutable :latest tag: {image}')
            return
        if '@sha256:' in image:
            if not DIGEST_RE.search(image):
                fail(f'{where}: app image has an invalid @sha256 digest: {image}')
            return
        tag_match = re.search(r':([A-Za-z0-9._-]+)$', image)
        if not tag_match or tag_match.group(1) == 'latest':
            fail(f'{where}: app image must use an immutable non-latest tag: {image}')
        return
    if not DIGEST_RE.search(image):
        fail(f'{where}: base image is not pinned by @sha256 digest: {image}')


def check_security(where, pod_spec):
    if pod_spec.get('hostNetwork') or pod_spec.get('hostPID') or pod_spec.get('hostIPC'):
        fail(f'{where}: host namespaces are forbidden')
    if pod_spec.get('automountServiceAccountToken') is not False:
        fail(f'{where}: automountServiceAccountToken must be false')
    pod_sc = pod_spec.get('securityContext') or {}
    if pod_sc.get('runAsNonRoot') is not True:
        fail(f'{where}: pod securityContext.runAsNonRoot must be true')
    if (pod_sc.get('seccompProfile') or {}).get('type') != 'RuntimeDefault':
        fail(f'{where}: pod seccompProfile.type must be RuntimeDefault')
    for volume in pod_spec.get('volumes') or []:
        if 'hostPath' in volume:
            fail(f'{where}: hostPath volume is forbidden')
    containers = (pod_spec.get('initContainers') or []) + (pod_spec.get('containers') or [])
    if not containers:
        fail(f'{where}: no containers found')
    for container in containers:
        cname = f"{where}/{container.get('name', 'unnamed')}"
        check_image(cname, container.get('image'))
        sc = container.get('securityContext') or {}
        if sc.get('allowPrivilegeEscalation') is not False:
            fail(f'{cname}: allowPrivilegeEscalation must be false')
        if sc.get('privileged') is not False:
            fail(f'{cname}: privileged must be false')
        if sc.get('readOnlyRootFilesystem') is not True:
            fail(f'{cname}: readOnlyRootFilesystem must be true')
        if 'ALL' not in (sc.get('capabilities') or {}).get('drop', []):
            fail(f'{cname}: capabilities.drop must include ALL')
        for env in container.get('env') or []:
            if 'PASSWORD' in str(env.get('name', '')).upper() and 'value' in env:
                fail(f'{cname}: secret env {env.get("name")} must use valueFrom')
            if env.get('name') == 'OIDC_CLIENT_SECRET' and 'value' in env:
                fail(f'{cname}: OIDC_CLIENT_SECRET must use secretKeyRef, not an inline value')


def check_public(docs, policies, base_policies):
    host = 'flowboard.example.internal'
    ingresses = [doc for doc in docs if doc['kind'] == 'Ingress']
    if len(ingresses) != 1:
        fail('public-ingress: expected exactly one Ingress')
        return
    ingress = ingresses[0]
    spec = ingress['spec']
    if ingress['apiVersion'] != 'networking.k8s.io/v1' or spec.get('ingressClassName') != 'nginx':
        fail('public-ingress: expected networking.k8s.io/v1 class nginx')
    if spec.get('tls') != [{'hosts': [host], 'secretName': 'flowboard-public-tls'}]:
        fail('public-ingress: incorrect TLS host or secret')
    service = {'name': 'flowboard-frontend', 'port': {'number': 3000}}
    route = {'path': '/', 'pathType': 'Prefix', 'backend': {'service': service}}
    if spec.get('rules') != [{'host': host, 'http': {'paths': [route]}}] or 'defaultBackend' in spec:
        fail('public-ingress: only the frontend on TCP/3000 may be routed')
    annotations = ingress['metadata'].get('annotations', {})
    if annotations.get('cert-manager.io/cluster-issuer') != 'flowboard-staging-issuer':
        fail('public-ingress: missing staging ClusterIssuer reference')
    for key, value in {
        'ssl-redirect': 'true', 'force-ssl-redirect': 'true',
        'hsts': 'true', 'hsts-max-age': '31536000', 'ssl-protocols': 'TLSv1.3',
        'proxy-body-size': '256k', 'limit-rpm': '600',
        'limit-burst-size': '600', 'limit-burst-multiplier': '1',
    }.items():
        if annotations.get('nginx.ingress.kubernetes.io/' + key) != value:
            fail(f'public-ingress: {key} must be {value}')

    frontend = policies.get('frontend-ingress', {}).get('spec', {})
    source = {'namespaceSelector': {'matchLabels': {'kubernetes.io/metadata.name': 'ingress-nginx'}}}
    rule = {'from': [source], 'ports': [{'protocol': 'TCP', 'port': 3000}]}
    if frontend.get('ingress') != [rule] or frontend.get('policyTypes') != ['Ingress']:
        fail('public-ingress: allow only ingress-nginx to frontend TCP/3000')
    # NetworkPolicy permissions are additive. A second policy can reopen port 3000.
    expected = dict(base_policies)
    if 'frontend-ingress' in expected:
        expected['frontend-ingress'] = dict(expected['frontend-ingress'], ingress=[rule])
    # BL-53: the OIDC egress policy is a component included only by this overlay.
    expected['backend-to-oidc'] = EXPECTED_EGRESS_SPECS['backend-to-oidc']
    if {name: doc['spec'] for name, doc in policies.items()} != expected:
        fail('public-ingress: only frontend-ingress and the OIDC egress component may change from base')
    for doc in docs:
        if doc['kind'] == 'Service' and doc['spec'].get('type', 'ClusterIP') != 'ClusterIP':
            fail('public-ingress: all Services must remain ClusterIP')

    deployments = {doc['metadata']['name']: doc['spec']['template'] for doc in docs
                   if doc['kind'] == 'Deployment'}
    tag = json.loads((pathlib.Path(repo_root) / 'backend/package.json').read_text())['version']
    for component in ('frontend', 'backend'):
        pod = deployments.get('flowboard-' + component, {}).get('spec', {})
        containers = pod.get('initContainers', []) + pod.get('containers', [])
        if not containers or any(c['image'] != f'{APP_IMAGE_PREFIX}{component}:{tag}' for c in containers):
            fail(f'public-ingress: {component} images must use release tag {tag}')
    configs = [doc for doc in docs if doc['kind'] == 'ConfigMap'
               and doc['metadata']['name'].startswith('flowboard-backend-config-')]
    data = configs[0]['data'] if len(configs) == 1 else {}
    if data.get('CORS_ORIGINS') != 'https://' + host or data.get('TRUST_PROXY') != '2':
        fail('public-ingress: expected HTTPS origin and TRUST_PROXY=2')
    if (data.get('AUTH_MODE') != 'enforced'
            or data.get('PUBLIC_INTERNET_MODE') != 'true'
            or data.get('AUTH_COOKIE_SECURE') != 'true'):
        fail('public-ingress: expected AUTH_MODE=enforced, PUBLIC_INTERNET_MODE=true and AUTH_COOKIE_SECURE=true')
    if data.get('OIDC_REDIRECT_URI') != 'https://' + host + '/api/auth/callback':
        fail('public-ingress: expected HTTPS OIDC redirect URI')
    elif 'flowboard-backend' in deployments:
        backend = deployments['flowboard-backend']['spec']['containers'][0]
        source = {'configMapRef': {'name': configs[0]['metadata']['name']}}
        if source not in backend.get('envFrom', []) or any(
                item['name'] in ('TRUST_PROXY', 'CORS_ORIGINS') for item in backend.get('env', [])):
            fail('public-ingress: backend must inherit proxy and origin settings from the ConfigMap')


for label, path in (('base', base_path), ('lan-nodeport', overlay_path), ('public-ingress', public_path)):
    docs = load_docs(path)
    kinds = {doc.get('kind') for doc in docs}
    for required in ('Namespace', 'Deployment', 'StatefulSet', 'CronJob', 'PersistentVolumeClaim', 'NetworkPolicy'):
        if required not in kinds:
            fail(f'{label}: missing required resource kind {required}')
    if 'Secret' in kinds:
        fail(f'{label}: rendered manifests must not embed Secret resources')

    for doc in docs:
        kind = doc.get('kind')
        name = (doc.get('metadata') or {}).get('name', kind)
        where = f'{label}:{kind}/{name}'
        if kind == 'Namespace':
            if (doc.get('metadata') or {}).get('name') != 'flowboard':
                fail(f'{where}: namespace must be named flowboard')
            labels = (doc.get('metadata') or {}).get('labels') or {}
            if labels.get('pod-security.kubernetes.io/enforce') != 'restricted':
                fail(f'{where}: namespace must enforce Restricted PSS')
            continue
        if (doc.get('metadata') or {}).get('namespace') != 'flowboard':
            fail(f'{where}: resource must target the flowboard namespace')
        pod_spec = pod_spec_for(doc)
        if pod_spec is not None:
            check_security(where, pod_spec)

    for name, key in (('flowboard-database-init', '10-flowboard-app-role.sh'),
                      ('flowboard-backup-script', 'backup-database-cluster.sh')):
        matching = [
            doc for doc in docs
            if doc.get('kind') == 'ConfigMap' and key in (doc.get('data') or {})
        ]
        if not matching:
            fail(f'{label}: missing ConfigMap data key {key}')
            continue
        script = matching[0]['data'][key]
        if name == 'flowboard-database-init':
            for required in ('NOSUPERUSER', 'NOCREATEDB', 'NOCREATEROLE', 'NOBYPASSRLS'):
                if required not in script:
                    fail(f'{label}: init script missing {required}')
        else:
            for required in ('mktemp', 'pg_restore --list', 'mv -f', 'find '):
                if required not in script:
                    fail(f'{label}: cluster backup script missing {required}')

    backend_configs = [
        doc for doc in docs
        if doc.get('kind') == 'ConfigMap'
        and doc['metadata']['name'].startswith('flowboard-backend-config-')
    ]
    if len(backend_configs) != 1:
        fail(f'{label}: expected exactly one flowboard-backend-config ConfigMap')
    else:
        config_data = backend_configs[0]['data']
        if 'OIDC_CLIENT_SECRET' in config_data:
            fail(f'{label}: flowboard-backend-config must not contain OIDC_CLIENT_SECRET')
        if label == 'public-ingress':
            expected_auth = {
                'AUTH_MODE': 'enforced',
                'PUBLIC_INTERNET_MODE': 'true',
                'AUTH_COOKIE_SECURE': 'true',
                'OIDC_REDIRECT_URI': 'https://flowboard.example.internal/api/auth/callback',
            }
        else:
            expected_auth = {
                'AUTH_MODE': 'disabled_trusted_lan',
                'PUBLIC_INTERNET_MODE': 'false',
                'AUTH_COOKIE_SECURE': 'false',
            }
        # Opening the board to every account of a provider is a choice for a
        # private copy, never for a manifest in this repository.
        expected_auth['OIDC_UNMAPPED_ACCESS'] = 'deny'
        for key, value in expected_auth.items():
            if config_data.get(key) != value:
                fail(f'{label}: backend ConfigMap {key} must be {value}')
        for key in ('OIDC_ISSUER', 'OIDC_CLIENT_ID', 'OIDC_REDIRECT_URI',
                    'OIDC_ROLE_CLAIM', 'OIDC_ADMIN_ROLES', 'OIDC_MEMBER_ROLES',
                    'OIDC_ADMIN_EMAILS', 'OIDC_MEMBER_EMAILS', 'SESSION_TTL_SEC'):
            if key not in config_data:
                fail(f'{label}: backend ConfigMap missing {key}')

    backend_deployments = [
        doc for doc in docs
        if doc.get('kind') == 'Deployment'
        and (doc.get('metadata') or {}).get('name') == 'flowboard-backend'
    ]
    if backend_deployments:
        backend_spec = backend_deployments[0].get('spec') or {}
        if backend_spec.get('replicas') != 1:
            fail(f'{label}: flowboard-backend must stay at replicas: 1 while migrations run in an init container')
        if (backend_spec.get('strategy') or {}).get('type') != 'Recreate':
            fail(f'{label}: flowboard-backend must keep strategy.type: Recreate at one replica')
        backend_pod = backend_spec.get('template', {}).get('spec', {})
        config_source = (
            {'configMapRef': {'name': backend_configs[0]['metadata']['name']}}
            if len(backend_configs) == 1 else None)
        for container in (backend_pod.get('initContainers') or []) + (backend_pod.get('containers') or []):
            cname = container.get('name')
            for env in container.get('env') or []:
                secret_ref = (env.get('valueFrom') or {}).get('secretKeyRef') or {}
                if secret_ref.get('name') == 'flowboard-database-admin':
                    fail(f'{label}: backend container {cname} must never use flowboard-database-admin')
            for source in container.get('envFrom') or []:
                if (source.get('secretRef') or {}).get('name') == 'flowboard-database-admin':
                    fail(f'{label}: backend container {cname} must never use flowboard-database-admin')
            # Everything except the two secrets comes from the hashed ConfigMap;
            # an inline env entry would silently override auth, proxy, origin or
            # OIDC settings from the generator (BL-53 review).
            allowed_env = {'DB_PASSWORD'} | ({'OIDC_CLIENT_SECRET'} if cname == 'backend' else set())
            inline_env = sorted(item.get('name') for item in container.get('env') or [])
            if any(name not in allowed_env for name in inline_env):
                fail(f'{label}: backend container {cname} may only inline {sorted(allowed_env)}; '
                     f'non-secret config must come from the ConfigMap (found {inline_env})')
            if config_source is not None and (container.get('envFrom') or []) != [config_source]:
                fail(f'{label}: backend container {cname} must inherit exactly the '
                     f'flowboard-backend-config ConfigMap and no other envFrom source')
        backend_container = next(
            (c for c in backend_pod.get('containers') or [] if c.get('name') == 'backend'), None)
        if backend_container is None:
            fail(f'{label}: backend Deployment has no backend container')
        else:
            env = {item.get('name'): item for item in backend_container.get('env') or []}
            db_password = (env.get('DB_PASSWORD', {}).get('valueFrom') or {}).get('secretKeyRef')
            if db_password != {'name': 'flowboard-database', 'key': 'DB_PASSWORD'}:
                fail(f'{label}: backend DB_PASSWORD must come from the flowboard-database secretKeyRef')
            oidc_secret = (env.get('OIDC_CLIENT_SECRET', {}).get('valueFrom') or {}).get('secretKeyRef')
            if oidc_secret != {'name': 'flowboard-oidc', 'key': 'OIDC_CLIENT_SECRET', 'optional': True}:
                fail(f'{label}: backend OIDC_CLIENT_SECRET must come from the optional flowboard-oidc secretKeyRef')

    statefulsets = [doc for doc in docs if doc.get('kind') == 'StatefulSet']
    if statefulsets:
        ss = statefulsets[0]
        container = ss['spec']['template']['spec']['containers'][0]
        env = {item['name']: item for item in container.get('env') or []}
        if env.get('POSTGRES_USER', {}).get('valueFrom', {}).get('configMapKeyRef', {}).get('key') != 'DB_ADMIN_USER':
            fail(f'{label}: statefulset POSTGRES_USER must come from DB_ADMIN_USER')
        admin_password = env.get('POSTGRES_PASSWORD', {}).get('valueFrom', {}).get('secretKeyRef', {})
        if admin_password != {'key': 'ADMIN_PASSWORD', 'name': 'flowboard-database-admin'}:
            fail(f'{label}: statefulset must use the separate flowboard-database-admin secret')
        if env.get('FLOWBOARD_APP_USER', {}).get('valueFrom', {}).get('configMapKeyRef', {}).get('key') != 'DB_USER':
            fail(f'{label}: statefulset FLOWBOARD_APP_USER must come from DB_USER')
        app_password = env.get('FLOWBOARD_APP_PASSWORD', {}).get('valueFrom', {}).get('secretKeyRef', {})
        if app_password != {'key': 'DB_PASSWORD', 'name': 'flowboard-database'}:
            fail(f'{label}: statefulset FLOWBOARD_APP_PASSWORD must use flowboard-database')
        mounts = {m['mountPath']: m for m in container.get('volumeMounts') or []}
        if '/docker-entrypoint-initdb.d' not in mounts or mounts['/docker-entrypoint-initdb.d'].get('readOnly') is not True:
            fail(f'{label}: database init ConfigMap must mount read-only at /docker-entrypoint-initdb.d')
    cronjobs = [doc for doc in docs if doc.get('kind') == 'CronJob']
    if cronjobs:
        cj = cronjobs[0]
        if not cj['spec'].get('schedule') or len(cj['spec']['schedule'].split()) != 5:
            fail(f'{label}: backup CronJob schedule must be a five-field cron expression')
        if cj['spec'].get('concurrencyPolicy') != 'Forbid':
            fail(f'{label}: backup CronJob must forbid concurrent runs')
        if cj['spec'].get('timeZone') != 'Etc/UTC':
            fail(f'{label}: backup CronJob must declare an explicit UTC timeZone')
        backup = cj['spec']['jobTemplate']['spec']['template']['spec']['containers'][0]
        env = {item['name']: item for item in backup.get('env') or []}
        if env.get('PGUSER', {}).get('valueFrom', {}).get('configMapKeyRef', {}).get('key') != 'DB_ADMIN_USER':
            fail(f'{label}: backup CronJob PGUSER must use DB_ADMIN_USER')
        if env.get('PGPASSWORD', {}).get('valueFrom', {}).get('secretKeyRef', {}) != {'key': 'ADMIN_PASSWORD', 'name': 'flowboard-database-admin'}:
            fail(f'{label}: backup CronJob must use the admin secret')
        mounts = {m['mountPath']: m for m in backup.get('volumeMounts') or []}
        if mounts.get('/backups', {}).get('name') != 'backups':
            fail(f'{label}: backup CronJob must mount the backups PVC at /backups')
        if mounts.get('/opt/flowboard', {}).get('readOnly') is not True:
            fail(f'{label}: backup CronJob script mount must be read-only')
        volumes = {v['name']: v for v in cj['spec']['jobTemplate']['spec']['template']['spec'].get('volumes') or []}
        if volumes.get('backups', {}).get('persistentVolumeClaim', {}).get('claimName') != 'flowboard-backups':
            fail(f'{label}: backup CronJob must mount flowboard-backups PVC')
        if volumes.get('backup-script', {}).get('configMap', {}).get('defaultMode') != 0o555:
            fail(f'{label}: backup script ConfigMap defaultMode must be 0555')

    pvcs = {doc['metadata']['name']: doc for doc in docs if doc.get('kind') == 'PersistentVolumeClaim'}
    backup_pvc = pvcs.get('flowboard-backups')
    if not backup_pvc:
        fail(f'{label}: missing flowboard-backups PVC')
    elif backup_pvc['spec'].get('accessModes') != ['ReadWriteOnce']:
        fail(f'{label}: backup PVC must be ReadWriteOnce')
    policies = {doc['metadata']['name']: doc for doc in docs if doc.get('kind') == 'NetworkPolicy'}
    if label == 'base':
        base_policies = {name: doc['spec'] for name, doc in policies.items()}
    if label == 'public-ingress':
        check_public(docs, policies, base_policies)
    elif 'Ingress' in kinds:
        fail(f'{label}: unexpected Ingress')
    required_policies = ['default-deny', 'allow-dns-egress', 'frontend-ingress', 'frontend-to-backend',
                         'backend-from-frontend', 'backend-to-database',
                         'database-from-backend', 'backup-to-database', 'database-from-backup']
    if label == 'public-ingress':
        required_policies.append('backend-to-oidc')
    for required in required_policies:
        if required not in policies:
            fail(f'{label}: missing NetworkPolicy {required}')
    if label != 'public-ingress' and 'backend-to-oidc' in policies:
        fail(f'{label}: backend-to-oidc egress must only be included by the public-ingress OIDC component')
    default_deny = policies.get('default-deny', {}).get('spec', {})
    if default_deny.get('podSelector') != {} or set(default_deny.get('policyTypes') or []) != {'Ingress', 'Egress'}:
        fail(f'{label}: default-deny must select all pods for Ingress and Egress')
    if default_deny.get('ingress') or default_deny.get('egress'):
        fail(f'{label}: default-deny must not allow any traffic')
    allowed_egress = set(EXPECTED_EGRESS_SPECS)
    if label != 'public-ingress':
        allowed_egress.discard('backend-to-oidc')
    for name, doc in policies.items():
        spec = doc.get('spec') or {}
        if name == 'default-deny':
            continue
        # Kubernetes infers Egress from an `egress` rule key even when
        # `policyTypes` is omitted, so any policy carrying egress rules or
        # declaring the Egress type must match an allowed spec exactly.
        if 'egress' not in spec and 'Egress' not in (spec.get('policyTypes') or []):
            continue
        if name not in allowed_egress:
            fail(f'{label}: unexpected Egress NetworkPolicy {name}')
        elif spec != EXPECTED_EGRESS_SPECS[name]:
            fail(f'{label}: {name} egress policy must match the expected spec (selector, rules and ports)')
    for db_policy in ('database-from-backend', 'database-from-backup'):
        spec = policies.get(db_policy, {}).get('spec', {})
        rules = spec.get('ingress') or []
        if not rules:
            fail(f'{label}: {db_policy} has no ingress rules')
        for rule in rules:
            if not rule.get('from'):
                fail(f'{label}: {db_policy} must not allow unrestricted database ingress')
            ports = rule.get('ports') or []
            if not ports or any(p.get('port') != 5432 or p.get('protocol') != 'TCP' for p in ports):
                fail(f'{label}: {db_policy} may only allow TCP/5432')

overlay_docs = load_docs(overlay_path)
node_ports = [
    port.get('nodePort')
    for doc in overlay_docs
    if doc.get('kind') == 'Service'
    for port in doc['spec'].get('ports') or []
]
if 30080 not in node_ports:
    fail('lan-nodeport: NodePort 30080 is missing')
cors_values = [
    value for doc in overlay_docs if doc.get('kind') == 'ConfigMap'
    for key, value in (doc.get('data') or {}).items()
    if key == 'CORS_ORIGINS'
]
if len(cors_values) != 1 or 'http://10.15.10.4:30080' not in cors_values[0].split(','):
    fail('lan-nodeport: CORS_ORIGINS must include http://10.15.10.4:30080')

for dockerfile in ('backend/Dockerfile', 'frontend/Dockerfile'):
    path = pathlib.Path(repo_root) / dockerfile
    stages = set()
    for line in path.read_text(encoding='utf-8').splitlines():
        fields = line.strip().split()
        if not fields or fields[0].upper() != 'FROM':
            continue
        ref = fields[1]
        if ref in stages or ref == 'scratch':
            continue
        if not DIGEST_RE.search(ref):
            fail(f'{dockerfile}: FROM {ref} is not pinned by @sha256 digest')
        if len(fields) >= 4 and fields[2].upper() == 'AS':
            stages.add(fields[3])
compose = yaml.safe_load((pathlib.Path(repo_root) / 'compose.yaml').read_text(encoding='utf-8'))
database = compose['services']['database']
if not DIGEST_RE.search(database.get('image', '')):
    fail('compose.yaml: database image is not pinned by @sha256 digest')
if 'DB_ADMIN_USER' not in (database.get('environment') or {}).get('POSTGRES_USER', ''):
    fail('compose.yaml: database POSTGRES_USER must use DB_ADMIN_USER')
if 'DB_USER' not in (database.get('environment') or {}).get('FLOWBOARD_APP_USER', ''):
    fail('compose.yaml: database FLOWBOARD_APP_USER must use DB_USER')
mounts = database.get('volumes') or []
if not any('init-database-roles.sh:/docker-entrypoint-initdb.d/10-flowboard-app-role.sh:ro' in str(m) for m in mounts):
    fail('compose.yaml: database init script mount is missing or not read-only')
for service_name in ('database', 'backend', 'frontend'):
    service = compose['services'][service_name]
    if service.get('read_only') is not True:
        fail(f'compose.yaml: {service_name} must keep read_only: true')
    if 'ALL' not in (service.get('cap_drop') or []):
        fail(f'compose.yaml: {service_name} must keep cap_drop: [ALL]')
    if 'no-new-privileges:true' not in (service.get('security_opt') or []):
        fail(f'compose.yaml: {service_name} must keep no-new-privileges:true')

if errors:
    for error in errors:
        print(f'ERROR: {error}', file=sys.stderr)
    raise SystemExit(1)
print('Kubernetes, Compose, PSS, NetworkPolicy, backup and digest-pin validation: PASS')
PY
