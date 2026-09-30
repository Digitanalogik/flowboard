#!/usr/bin/env bash
set -euo pipefail

base_url="${1:-http://10.15.10.4:30001}"
base_url="${base_url%/}"

for tool in curl jq; do
  if ! command -v "$tool" >/dev/null 2>&1; then
    echo "Required command is missing: $tool" >&2
    exit 1
  fi
done

headers_file="$(mktemp)"
assignee_id=""
task_id=""

cleanup() {
  if [[ -n "$task_id" ]]; then
    curl --fail --silent --show-error -o /dev/null -X DELETE "$base_url/api/tasks/$task_id" || true
  fi
  if [[ -n "$assignee_id" ]]; then
    curl --fail --silent --show-error -o /dev/null -X DELETE "$base_url/api/assignees/$assignee_id" || true
  fi
  rm -f "$headers_file"
}
trap cleanup EXIT

echo "[1/6] Frontend route"
curl --fail --silent --show-error -o /dev/null "$base_url/"

echo "[2/6] Backend readiness through the same-origin proxy"
curl --fail --silent --show-error "$base_url/api/health/ready" | jq -e '.status == "ready"' >/dev/null

echo "[3/6] Browser preflight contract"
curl --fail --silent --show-error -D "$headers_file" -o /dev/null -X OPTIONS \
  -H "Origin: $base_url" \
  -H "Access-Control-Request-Method: POST" \
  -H "Access-Control-Request-Headers: content-type" \
  "$base_url/api/assignees"
if ! grep -Fqi "access-control-allow-origin: $base_url" "$headers_file"; then
  echo "The API did not return the expected Access-Control-Allow-Origin header for $base_url" >&2
  exit 1
fi

echo "[4/6] Read workflow states"
state_id="$(curl --fail --silent --show-error "$base_url/api/states" | jq -er '.[0].id')"

echo "[5/6] Create and read persisted records"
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

echo "[6/6] Delete temporary records"
curl --fail --silent --show-error -o /dev/null -X DELETE "$base_url/api/tasks/$task_id"
task_id=""
curl --fail --silent --show-error -o /dev/null -X DELETE "$base_url/api/assignees/$assignee_id"
assignee_id=""

echo "Flowboard external-route smoke test: PASS"
