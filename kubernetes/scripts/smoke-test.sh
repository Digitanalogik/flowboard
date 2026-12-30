#!/usr/bin/env bash
set -euo pipefail

base_url="${1:-http://10.15.10.4:30080}"
base_url="${base_url%/}"

for tool in curl jq; do
  if ! command -v "$tool" >/dev/null 2>&1; then
    echo "Required command is missing: $tool" >&2
    exit 1
  fi
done

headers_file="$(mktemp)"
page_file="$(mktemp)"
api_headers="$(mktemp)"
page_headers="$(mktemp)"
asset_headers="$(mktemp)"
assignee_id=""
task_id=""
long_task_id=""

cleanup() {
  if [[ -n "$task_id" ]]; then
    curl --fail --silent --show-error -o /dev/null -X DELETE "$base_url/api/tasks/$task_id" || true
  fi
  if [[ -n "$long_task_id" ]]; then
    curl --fail --silent --show-error -o /dev/null -X DELETE "$base_url/api/tasks/$long_task_id" || true
  fi
  if [[ -n "$assignee_id" ]]; then
    curl --fail --silent --show-error -o /dev/null -X DELETE "$base_url/api/assignees/$assignee_id" || true
  fi
  rm -f "$headers_file" "$page_file" "$api_headers" "$page_headers" "$asset_headers"
}
trap cleanup EXIT

# Nginx add_header inheritance (BL-06): /api/* must not duplicate the SPA
# header set on top of the backend Helmet headers, while / and cached static
# assets must keep the full set.
header_count() {
  grep -Fic "$1:" "$2" || true
}

assert_no_duplicates() { # header, file, label
  local count
  count="$(header_count "$1" "$2")"
  if (( count > 1 )); then
    echo "Duplicate $1 header on $3 ($count occurrences)" >&2
    exit 1
  fi
}

assert_present() { # header, file, label
  if ! grep -Eiq "^$1:" "$2"; then
    echo "Missing $1 header on $3" >&2
    exit 1
  fi
}

echo "[1/8] Frontend route"
curl --fail --silent --show-error -o /dev/null "$base_url/"

echo "[2/8] Backend readiness through the same-origin proxy"
curl --fail --silent --show-error "$base_url/api/health/ready" | jq -e '.status == "ready"' >/dev/null

echo "[3/8] Browser preflight contract"
curl --fail --silent --show-error -D "$headers_file" -o /dev/null -X OPTIONS \
  -H "Origin: $base_url" \
  -H "Access-Control-Request-Method: POST" \
  -H "Access-Control-Request-Headers: content-type" \
  "$base_url/api/assignees"
if ! grep -Fqi "access-control-allow-origin: $base_url" "$headers_file"; then
  echo "The API did not return the expected Access-Control-Allow-Origin header for $base_url" >&2
  exit 1
fi

echo "[4/8] Proxy security-header contract"
curl --fail --silent --show-error -D "$api_headers" -o /dev/null "$base_url/api/health/ready"
for header in content-security-policy x-frame-options x-content-type-options referrer-policy permissions-policy; do
  assert_no_duplicates "$header" "$api_headers" "/api/*"
done

curl --fail --silent --show-error -D "$page_headers" -o "$page_file" "$base_url/"
for header in content-security-policy x-frame-options x-content-type-options referrer-policy permissions-policy; do
  assert_present "$header" "$page_headers" "/ (SPA HTML)"
done
if ! grep -Eiq "^x-frame-options: DENY" "$page_headers"; then
  echo "The SPA HTML did not return X-Frame-Options: DENY" >&2
  exit 1
fi

assets="$(grep -oE '/assets/[^"]+\.(js|css)' "$page_file" | sort -u)"
if [[ -z "$assets" ]]; then
  echo "The SPA HTML did not reference any built /assets/* file" >&2
  exit 1
fi
while read -r asset; do
  curl --fail --silent --show-error -D "$asset_headers" -o /dev/null "$base_url$asset"
  for header in content-security-policy x-frame-options x-content-type-options referrer-policy permissions-policy cache-control; do
    assert_present "$header" "$asset_headers" "$asset"
  done
  if ! grep -Eiq "^cache-control:.*public" "$asset_headers"; then
    echo "The static asset $asset did not return a public cache policy" >&2
    exit 1
  fi
done <<< "$assets"

missing_code="$(curl --silent --show-error -o /dev/null -w '%{http_code}' "$base_url/assets/bl06-missing-probe.js")"
if [[ "$missing_code" != "404" ]]; then
  echo "A missing static asset returned $missing_code instead of 404" >&2
  exit 1
fi

deep_code="$(curl --silent --show-error -D "$page_headers" -o /dev/null -w '%{http_code}' "$base_url/archive")"
if [[ "$deep_code" != "200" ]]; then
  echo "The SPA deep link /archive returned $deep_code instead of 200" >&2
  exit 1
fi
if ! grep -Eiq "^content-type: text/html" "$page_headers"; then
  echo "The SPA deep link /archive did not return text/html" >&2
  exit 1
fi

oversize_file="$(mktemp)"
head -c 300000 /dev/zero | tr '\0' 'a' > "$oversize_file"
oversize_code="$(curl --silent --show-error -o /dev/null -w '%{http_code}' -X POST \
  -H 'Content-Type: application/json' \
  --data-binary "@$oversize_file" \
  "$base_url/api/tasks")"
rm -f "$oversize_file"
if [[ "$oversize_code" != "413" ]]; then
  echo "A 300000-byte body returned $oversize_code instead of 413" >&2
  exit 1
fi

echo "[5/8] Read workflow states"
state_id="$(curl --fail --silent --show-error "$base_url/api/states" | jq -er '.[0].id')"

echo "[6/8] Create and read persisted records"
assignee_payload="$(jq -nc --arg name "Kubernetes smoke $(date -u +%Y%m%dT%H%M%SZ)" '{name:$name, avatarColor:"#6366f1"}')"
assignee_id="$(curl --fail --silent --show-error -X POST \
  -H "Origin: $base_url" -H 'Content-Type: application/json' \
  --data "$assignee_payload" "$base_url/api/assignees" | jq -er '.id')"

task_payload="$(jq -nc --arg stateId "$state_id" --arg assigneeId "$assignee_id" \
  '{title:"Kubernetes smoke task",description:"Temporary end-to-end verification record",stateId:$stateId,assigneeId:$assigneeId,priority:"MEDIUM",dueDate:null}')"
task_id="$(curl --fail --silent --show-error -X POST \
  -H "Origin: $base_url" -H 'Content-Type: application/json' \
  --data "$task_payload" "$base_url/api/tasks" | jq -er '.id')"
curl --fail --silent --show-error "$base_url/api/tasks/$task_id" | jq -e --arg id "$task_id" '.id == $id' >/dev/null

echo "[7/8] 20,000-character UTF-8 description through the proxy"
long_payload="$(jq -nc --arg stateId "$state_id" --arg assigneeId "$assignee_id" \
  --arg description "$(jq -rn '("🚀" * 20000)')" \
  '{title:"Body-size probe",description:$description,stateId:$stateId,assigneeId:$assigneeId,priority:"MEDIUM",dueDate:null}')"
long_task_id="$(curl --fail --silent --show-error -X POST \
  -H "Origin: $base_url" -H 'Content-Type: application/json' \
  --data "$long_payload" "$base_url/api/tasks" | jq -er '.id')"
curl --fail --silent --show-error "$base_url/api/tasks/$long_task_id" \
  | jq -e '(.description | length) == 20000' >/dev/null

echo "[8/8] Delete temporary records"
curl --fail --silent --show-error -o /dev/null -X DELETE "$base_url/api/tasks/$task_id"
task_id=""
curl --fail --silent --show-error -o /dev/null -X DELETE "$base_url/api/tasks/$long_task_id"
long_task_id=""
curl --fail --silent --show-error -o /dev/null -X DELETE "$base_url/api/assignees/$assignee_id"
assignee_id=""

echo "Flowboard external-route smoke test: PASS"
