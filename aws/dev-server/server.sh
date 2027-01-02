#!/usr/bin/env bash
# A private Flowboard test server on AWS, for one person and made-up data. It uses
# your own AWS credentials, so run it yourself. docs/AWS.md has the prices and the
# reasons.
set -euo pipefail

readonly region="${FLOWBOARD_AWS_REGION:-eu-north-1}"
readonly stack=flowboard-dev-server
readonly repository=https://github.com/Digitanalogik/flowboard
here="$(cd -- "$(dirname -- "${BASH_SOURCE[0]}")" && pwd -P)"
export AWS_PAGER=''

usage() {
  cat <<'USAGE'
Usage: aws/dev-server/server.sh <command>

  create [options]       Create the server. Shows the price and asks first.
  start, stop            Turn the server on or off. The tasks stay.
  status                 Show whether it is on and when AWS stops it.
  open [port]            Open the board at http://localhost:4000, or at another
                         port, until you press Ctrl+C.
  deploy [commit]        Build and start another version, by default the newest
                         on main. The tasks stay.
  schedule HH:MM [zone]  Change the time when AWS stops the server every day.
  remove                 Delete the server and its board. Asks first.

Options for create:
  --stop-at HH:MM        When AWS stops the server every day. Default 23:00.
  --time-zone ZONE       The time zone of that time. Default: this computer's.
  --commit COMMIT        The version to build. Default: the newest on main.
  --email ADDRESS        Who gets an email if a month costs more than the budget.
  --budget USD           The budget, default 5. It counts the whole account.
  --only-this-server     Count only this server. Works only after you switch on
                         the cost allocation tag Project in AWS billing.

Choose the AWS account with AWS_PROFILE, as with any aws command.
USAGE
}

die() {
  printf 'server: %s\n' "$*" >&2
  exit 1
}

confirm() {
  local answer=''
  read -r -p "$1 [y/N] " answer || true
  [[ "$answer" == [yY] ]] || die 'Stopped. Nothing was changed.'
}

announce() {
  command -v aws >/dev/null || die 'The AWS command line (aws) is not installed.'
  account="$(aws sts get-caller-identity --region "$region" --query Account --output text)" ||
    die 'AWS did not accept your credentials. Sign in first.'
  printf '%s\nAccount %s, region %s, stack %s.\n' "$1" "$account" "$region" "$stack"
}

# --- the stack ------------------------------------------------------------

# Only AWS's own "does not exist" means no. Any other failure stops the script, so that
# a lost connection never looks like a server that is gone.
exists() {
  local answer
  answer="$(aws cloudformation describe-stacks --region "$region" --stack-name "$stack" 2>&1)" && return
  [[ "$answer" == *'does not exist'* ]] || die "AWS did not say if there is a server. $answer"
  return 1
}

parameter() {
  aws cloudformation describe-stacks --region "$region" --stack-name "$stack" \
    --query "Stacks[0].Parameters[?ParameterKey=='$1'].ParameterValue | [0]" --output text
}

# The state of the stack, named as CloudFormation names it.
stack_status() {
  aws cloudformation describe-stacks --region "$region" --stack-name "$stack" \
    --query 'Stacks[0].StackStatus' --output text
}

# Waits for an operation that AWS is already running on the stack. A waiter that ends
# on a rollback reports an error, so the state is read again afterwards instead.
wait_for_stack() { # <StackStatus>
  {
    case "$1" in
      CREATE_IN_PROGRESS) aws cloudformation wait stack-create-complete --region "$region" --stack-name "$stack" ;;
      DELETE_IN_PROGRESS) aws cloudformation wait stack-delete-complete --region "$region" --stack-name "$stack" ;;
      *) aws cloudformation wait stack-update-complete --region "$region" --stack-name "$stack" ;;
    esac
  } || true
}

find_server() {
  exists || die 'There is no server. "create" makes one.'
  server="$(aws cloudformation describe-stacks --region "$region" --stack-name "$stack" \
    --query "Stacks[0].Outputs[?OutputKey=='Server'].OutputValue | [0]" --output text)"
  [[ "$server" == i-* ]] || die 'The server was not created completely. Run "remove" and try again.'
}

explain_failure() {
  printf '\nWhat AWS refused:\n' >&2
  aws cloudformation describe-stack-events --region "$region" --stack-name "$stack" \
    --query "StackEvents[?contains(ResourceStatus, 'FAILED')].[LogicalResourceId, ResourceStatusReason]" \
    --output text >&2 || true
}

# Settings that are not given keep their values, most importantly the image.
apply_template() {
  aws cloudformation deploy --region "$region" --stack-name "$stack" \
    --template-file "$here/template.yaml" --capabilities CAPABILITY_IAM \
    --tags "Project=$stack" --no-fail-on-empty-changeset --parameter-overrides "$@" ||
    {
      explain_failure
      die "$failure_advice"
    }
}

# No update may replace the server, because its disk holds the board.
protect_board() {
  aws cloudformation set-stack-policy --region "$region" --stack-name "$stack" \
    --stack-policy-body '{"Statement":[
      {"Effect":"Allow","Principal":"*","Action":"Update:*","Resource":"*"},
      {"Effect":"Deny","Principal":"*","Action":["Update:Replace","Update:Delete"],"Resource":"LogicalResourceId/Server"}]}'
}

# --- the server -----------------------------------------------------------

readonly no_answer='AWS does not answer. The server goes on by itself. Look at it later with "status".'

server_state() {
  aws ec2 describe-instances --region "$region" --instance-ids "$server" \
    --query 'Reservations[0].Instances[0].State.Name' --output text
}

require_running() {
  local state
  state="$(server_state)"
  [[ "$state" == running ]] || die "The server is $state. Turn it on with \"start\"."
}

# A server that has just started needs a moment before it takes commands.
wait_for_contact() {
  local ping misses=0
  for _ in {1..60}; do
    ping="$(aws ssm describe-instance-information --region "$region" \
      --filters "Key=InstanceIds,Values=$server" \
      --query 'InstanceInformationList[0].PingStatus' --output text)" ||
      ((++misses < 5)) || die "$no_answer"
    [[ "$ping" != Online ]] || return 0
    sleep 5
  done
  die 'The server is on, but Session Manager does not reach it. Try "stop" and "start".'
}

# Runs a command on the server, waits for it and prints what it says.
on_server() { # <seconds it may take> <command, with any double quote as \">
  local id state misses=0
  wait_for_contact
  id="$(aws ssm send-command --region "$region" --instance-ids "$server" \
    --document-name AWS-RunShellScript --query Command.CommandId --output text \
    --parameters "{\"commands\":[\"$2\"],\"executionTimeout\":[\"$1\"]}")" ||
    die 'AWS did not pass the command on to the server. Look at the server with "status".'
  while sleep 5; do
    # This can take a long time, so one lost connection is no reason to give up.
    state="$(aws ssm get-command-invocation --region "$region" --instance-id "$server" \
      --command-id "$id" --query Status --output text)" || state=Unknown
    case "$state" in
      Unknown) ((++misses < 5)) || die "$no_answer" ;;
      Pending | InProgress | Delayed) misses=0 && printf '.' ;;
      *) break ;;
    esac
  done
  printf '\n'
  aws ssm get-command-invocation --region "$region" --instance-id "$server" \
    --command-id "$id" --query '[StandardOutputContent, StandardErrorContent]' --output text
  [[ "$state" == Success ]]
}

# shellcheck disable=SC2016 # the server fills these in, not this computer
readonly version_and_health='if [ -s /opt/flowboard.commit ]; then echo \"Version  $(cat /opt/flowboard.commit)\"; echo \"Board    $(curl -sS http://127.0.0.1:3000/api/health/ready 2>&1)\"; else echo \"No version is ready yet. The log of the first build ends:\"; tail -n 5 /var/log/cloud-init-output.log; fi'
readonly board_answers='timeout 240 sh -c \"until curl -fsS -o /dev/null http://127.0.0.1:3000/api/health/ready; do sleep 3; done\" 2>/dev/null'

# The server fetches the source from GitHub, so the commit has to be there.
find_commit() { # [commit; without it, the newest on main]
  local commit=''
  if [[ -z "${1:-}" ]]; then
    commit="$(git ls-remote "$repository.git" refs/heads/main | cut -f 1)" || true
    [[ "$commit" =~ ^[0-9a-f]{40}$ ]] || die 'GitHub did not say what is newest on main. Try again.'
  else
    commit="$(git -C "$here" rev-parse --verify --quiet "$1^{commit}")" ||
      die "This checkout has no commit $1. Run \"git fetch\" first."
    curl --fail --silent --output /dev/null "$repository/commit/$commit" ||
      die "GitHub does not have commit ${commit:0:7}. Push it first."
  fi
  printf '%s' "$commit"
}

# --- times ----------------------------------------------------------------

this_time_zone() {
  local zone
  zone="$(readlink -f /etc/localtime || true)"
  [[ "$zone" == */zoneinfo/* ]] && printf '%s' "${zone#*/zoneinfo/}" || printf 'UTC'
}

check_time() {
  [[ "$1" =~ ^([01][0-9]|2[0-3]):[0-5][0-9]$ ]] || die 'Give the time as HH:MM, for example 23:00.'
  [[ -f "/usr/share/zoneinfo/$2" ]] || die "There is no time zone $2. Use a name such as Europe/Stockholm."
}

cron_at() {
  printf 'cron(%d %d * * ? *)' "$((10#${1#*:}))" "$((10#${1%:*}))"
}

minutes_until() {
  local now
  now="$(TZ="$2" date +%H:%M)"
  printf '%d' "$(((10#${1%:*} * 60 + 10#${1#*:} - 10#${now%:*} * 60 - 10#${now#*:} + 1440) % 1440))"
}

# --- commands -------------------------------------------------------------

# Every running t4g.small in the account shares the free hours, in all regions. If a
# region does not answer, the number is unknown and not smaller.
count_small_servers() {
  local name
  for name in $(aws ec2 describe-regions --region "$region" \
    --query 'Regions[].RegionName' --output text); do
    {
      aws ec2 describe-instances --region "$name" --output text \
        --filters Name=instance-type,Values=t4g.small Name=instance-state-name,Values=running \
        --query 'length(Reservations[].Instances[])' || echo unknown
    } &
  done | awk '!/^[0-9]+$/ { unknown = 1 } { sum += $1 } END { print NR && !unknown ? sum : "unknown" }'
}

create_budget() { # <email> <usd> <account or server>
  local filter='' mail="Subscribers=[{SubscriptionType=EMAIL,Address=$1}]"
  # The budget is not in the template, because CloudFormation in Stockholm has none.
  # shellcheck disable=SC2016 # AWS writes a tag filter as user:<key>$<value>
  [[ "$3" == account ]] || filter=',CostFilters={TagKeyValue=[user:Project$'"$stack]}"
  aws budgets create-budget --region us-east-1 --account-id "$account" \
    --budget "BudgetName=$stack,BudgetType=COST,TimeUnit=MONTHLY,BudgetLimit={Amount=$2,Unit=USD}$filter" \
    --notifications-with-subscribers \
    "Notification={NotificationType=ACTUAL,ComparisonOperator=GREATER_THAN,Threshold=100},$mail" \
    "Notification={NotificationType=FORECASTED,ComparisonOperator=GREATER_THAN,Threshold=100},$mail" \
    --resource-tags "Key=Project,Value=$stack"
}

create() {
  local stop_at=23:00 zone wanted='' email='' budget=5 scope=account
  zone="$(this_time_zone)"
  while (($#)); do
    case "$1" in
      --only-this-server) scope=server ;;
      --stop-at | --time-zone | --commit | --email | --budget)
        [[ -n "${2:-}" ]] || die "$1 needs a value."
        case "$1" in
          --stop-at) stop_at="$2" ;;
          --time-zone) zone="$2" ;;
          --commit) wanted="$2" ;;
          --email) email="$2" ;;
          --budget) budget="$2" ;;
        esac
        shift
        ;;
      *) die "Unknown option $1. See \"help\"." ;;
    esac
    shift
  done
  check_time "$stop_at" "$zone"
  [[ "$budget" =~ ^[1-9][0-9]*$ ]] || die 'Give the budget in whole dollars.'
  [[ -z "$email" || "$email" == ?*@?*.?* ]] || die "$email is not an email address."
  local commit
  commit="$(find_commit "$wanted")"
  (($(minutes_until "$stop_at" "$zone") > 90)) ||
    die "AWS would stop the server at $stop_at, before the first build is ready. Create it after that, or choose another --stop-at."

  announce 'Creates a private test server for Flowboard.'
  ! exists || die 'The server exists already. See "status".'
  local others alert='none. Add --email to get one.'
  others="$(count_small_servers)"
  [[ -z "$email" ]] ||
    alert="email to $email when $([[ "$scope" == account ]] && echo 'the whole account' || echo 'this server') passes $budget dollars in a month"
  cat <<SUMMARY

  Server   one t4g.small with a 10 GB disk. No port is open to the internet.
  Version  commit ${commit:0:7}
  Stops    every day at $stop_at, $zone. Only you start it.
  Price    about 0.84 dollars a month for the disk, and half a cent for each hour
           that it is on. Without free hours an hour costs 2.2 cents. Prices are
           for Stockholm, without VAT.
  Free     750 hours a month until the end of 2027, shared by every t4g.small in
           the account. Others running now: $others
  Alert    $alert

SUMMARY
  confirm 'Create it?'

  local image
  image="$(aws ssm get-parameter --region "$region" --query Parameter.Value --output text \
    --name /aws/service/ami-amazon-linux-latest/al2023-ami-kernel-default-arm64)" ||
    die 'AWS did not name its newest Amazon Linux. Nothing was created.'
  # Before the server, so that an interrupted creation cannot leave one without an alert.
  [[ -z "$email" ]] || create_budget "$email" "$budget" "$scope" ||
    printf 'server: The cost alert was not created. The server works without it.\n' >&2
  failure_advice='The server was not created. Run "remove" before you try again.'
  apply_template "ImageId=$image" "Commit=$commit" \
    "StopSchedule=$(cron_at "$stop_at")" "StopTimeZone=$zone"
  protect_board ||
    printf 'server: The rule that keeps the server from being replaced was not set. "schedule" sets it again.\n' >&2

  find_server
  printf 'The server is on and builds Flowboard. This is slow the first time. You can also close this and look later with "status".\n'
  on_server 7200 "cloud-init status --wait >/dev/null || { tail -n 30 /var/log/cloud-init-output.log; exit 1; }; $board_answers" ||
    die 'The first build failed. The reason is above. "deploy" tries again.'
  printf 'The board is ready. Open it with "open", and turn the server off with "stop".\n'
  plugin_installed || explain_plugin
}

plugin_installed() {
  command -v session-manager-plugin >/dev/null
}

explain_plugin() {
  printf 'server: "open" needs the Session Manager plugin, which does not come with aws. Install it from\n  https://docs.aws.amazon.com/systems-manager/latest/userguide/session-manager-working-with-install-plugin.html\n' >&2
}

start() {
  announce 'Turns the server on.'
  find_server
  aws ec2 start-instances --region "$region" --instance-ids "$server" --output text >/dev/null
  aws ec2 wait instance-running --region "$region" --instance-ids "$server" ||
    die 'AWS did not say that the server is on. Check it with "status".'
  on_server 300 "$board_answers" ||
    die 'The server is on, but the board does not answer. "deploy" builds it again.'
  printf 'The board is ready. Open it with "open".\n'
}

stop() {
  announce 'Turns the server off.'
  find_server
  aws ec2 stop-instances --region "$region" --instance-ids "$server" --output text >/dev/null
  aws ec2 wait instance-stopped --region "$region" --instance-ids "$server" ||
    die 'AWS did not say that the server is off. Check it with "status".'
  printf 'The server is off. Only its disk costs now, about 0.84 dollars a month.\n'
}

status() {
  announce 'Flowboard test server.'
  find_server
  local state cron
  state="$(server_state)"
  cron="$(parameter StopSchedule)"
  printf 'Server   %s\n' "$state"
  if [[ "$cron" =~ ^cron\(([0-9]+)\ ([0-9]+)\  ]]; then
    printf 'Stops    every day at %02d:%02d, %s\n' "${BASH_REMATCH[2]}" "${BASH_REMATCH[1]}" "$(parameter StopTimeZone)"
  fi
  printf 'Free     t4g.small servers running in the account, this one included: %s\n' "$(count_small_servers)"
  [[ "$state" != running ]] || on_server 60 "$version_and_health" || true
}

open_board() {
  local port="${1:-4000}"
  if [[ ! "$port" =~ ^[1-9][0-9]{3,4}$ ]] || ((port < 1024 || port > 65535)); then
    die 'Give a port from 1024 to 65535.'
  fi
  announce 'Opens a tunnel from this computer to the board.'
  plugin_installed || {
    explain_plugin
    exit 1
  }
  find_server
  require_running
  if (exec 3<>"/dev/tcp/127.0.0.1/$port") 2>/dev/null; then
    die "Something on this computer already uses port $port. Choose another, for example: open $((port + 1))"
  fi
  printf 'Open http://localhost:%s in your browser. Ctrl+C closes the tunnel. AWS closes it after 20 quiet minutes.\n' "$port"
  exec aws ssm start-session --region "$region" --target "$server" \
    --document-name AWS-StartPortForwardingSession \
    --parameters "{\"portNumber\":[\"3000\"],\"localPortNumber\":[\"$port\"]}"
}

deploy() {
  local commit
  commit="$(find_commit "${1:-}")"
  announce "Builds and starts commit ${commit:0:7} on the server. The board keeps answering until the new version is ready."
  find_server
  require_running
  on_server 7200 "/usr/local/sbin/flowboard-deploy $commit" ||
    die 'The deploy failed. The reason is above. "status" shows if the board still works. If not, deploy the version that worked.'
}

schedule() {
  local zone="${2:-}"
  announce 'Changes when AWS stops the server.'
  find_server
  [[ -n "$zone" ]] || zone="$(parameter StopTimeZone)"
  check_time "${1:-}" "$zone"
  failure_advice='The time was not changed.'
  protect_board || die "$failure_advice"
  apply_template "StopSchedule=$(cron_at "$1")" "StopTimeZone=$zone"
  printf 'AWS stops the server every day at %s, %s.\n' "$1" "$zone"
}

has_budget() {
  local answer
  answer="$(aws budgets describe-budget --region us-east-1 --account-id "$account" \
    --budget-name "$stack" 2>&1)" && return
  [[ "$answer" == *NotFoundException* ]] || die "AWS did not say if there is a cost alert. $answer"
  return 1
}

remove() {
  announce 'Deletes the server, its board and everything created for it.'
  exists || has_budget || die 'There is nothing to delete.'
  confirm 'Delete it, with every task on its board?'
  if exists; then
    # CloudFormation refuses a delete while it is working on the stack, so a removal
    # started after an interrupted one waits for that to finish first.
    local state
    state="$(stack_status)"
    if [[ "$state" == *_IN_PROGRESS || "$state" == *_CLEANUP_IN_PROGRESS ]]; then
      printf 'AWS is still working on the stack. Waiting for it.\n'
      wait_for_stack "$state"
      if exists; then
        state="$(stack_status)"
        [[ "$state" != *_IN_PROGRESS && "$state" != *_CLEANUP_IN_PROGRESS ]] ||
          die 'AWS is still working on it. Run "remove" again in a few minutes.'
      else
        state=''
      fi
    fi
    if [[ -n "$state" ]]; then
      aws cloudformation delete-stack --region "$region" --stack-name "$stack"
      printf 'Deleting. This takes some minutes.\n'
      aws cloudformation wait stack-delete-complete --region "$region" --stack-name "$stack" ||
        {
          explain_failure
          die 'Some of it is still there. Run "remove" again.'
        }
    fi
    printf 'The server and its board are deleted.\n'
  fi
  if has_budget; then
    aws budgets delete-budget --region us-east-1 --account-id "$account" --budget-name "$stack" ||
      die 'The cost alert is still there. Run "remove" again.'
    printf 'The cost alert is deleted.\n'
  fi
  local left
  left="$(aws resourcegroupstaggingapi get-resources --region "$region" \
    --tag-filters "Key=Project,Values=$stack" \
    --query 'ResourceTagMappingList[].ResourceARN' --output text)" ||
    die 'AWS did not say if anything else is left.'
  [[ -z "$left" ]] ||
    printf 'AWS still lists these. A deleted server can stay on the list for an hour:\n%s\n' "$left"
}

command="${1:-}"
(($# == 0)) || shift
case "$command" in
  create | start | stop | status | deploy | schedule | remove) "$command" "$@" ;;
  open) open_board "$@" ;;
  -h | --help | help) usage ;;
  *)
    usage >&2
    exit 2
    ;;
esac
