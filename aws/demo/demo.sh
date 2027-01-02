#!/usr/bin/env bash
# Puts the Flowboard that runs in the browser alone online with S3 and CloudFront. It
# uses your own AWS credentials, so run it yourself. docs/AWS.md has the prices and
# the reasons.
set -euo pipefail

readonly region=us-east-1 # CloudFront's firewall and plans exist only here
readonly stack=flowboard-demo
readonly tag_value=flowboard-demo
here="$(cd -- "$(dirname -- "${BASH_SOURCE[0]}")" && pwd -P)"
frontend="$(cd -- "$here/../../frontend" && pwd -P)"
export AWS_PAGER=''

usage() {
  cat <<'USAGE'
Usage: aws/demo/demo.sh <command>

  publish   Build the page from the current commit and put it online. Asks first if
            the commit is not on origin/main. The first time it also shows the price
            and asks, and takes some minutes.
  status    Show the address, what is published and the pricing plan.
  off       Take the page offline. Nothing is deleted.
  on        Bring the page back at the same address.
  remove    Delete the page with its CloudFront address, plan, firewall and files.
            Asks first.

Choose the AWS account with AWS_PROFILE, as with any aws command.
USAGE
}

die() {
  printf 'demo: %s\n' "$*" >&2
  exit 1
}

need() {
  local tool
  for tool; do
    command -v "$tool" >/dev/null || die "$tool is not installed."
  done
}

confirm() {
  local answer=''
  read -r -p "$1 [y/N] " answer || true
  [[ "$answer" == [yY] ]] || die 'Stopped. Nothing was changed.'
}

announce() {
  local account
  account="$(aws sts get-caller-identity --region "$region" --query Account --output text)" ||
    die 'AWS did not accept your credentials. Sign in first.'
  printf '%s\nAccount %s, region %s, stack %s.\n' "$1" "$account" "$region" "$stack"
}

# Only AWS's own "does not exist" means no. Any other failure stops the script, so that
# a lost connection never looks like a page that is gone.
exists() {
  local answer
  answer="$(aws cloudformation describe-stacks --region "$region" --stack-name "$stack" 2>&1)" && return
  [[ "$answer" == *'does not exist'* ]] || die "AWS did not say if there is a page. $answer"
  return 1
}

output() {
  aws cloudformation describe-stacks --region "$region" --stack-name "$stack" \
    --query "Stacks[0].Outputs[?OutputKey=='$1'].OutputValue | [0]" --output text
}

# Prints "true" when the page is on and "false" when it is off.
enabled() {
  aws cloudformation describe-stacks --region "$region" --stack-name "$stack" \
    --query "Stacks[0].Parameters[?ParameterKey=='Enabled'].ParameterValue | [0]" --output text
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

explain_failure() {
  printf '\nWhat AWS refused:\n' >&2
  aws cloudformation describe-stack-events --region "$region" --stack-name "$stack" \
    --query "StackEvents[?contains(ResourceStatus, 'FAILED')].[LogicalResourceId, ResourceStatusReason]" \
    --output text >&2 || true
}

deploy() {
  aws cloudformation deploy --region "$region" --stack-name "$stack" \
    --template-file "$here/template.yaml" --parameter-overrides "Enabled=$1" \
    --tags "Project=$tag_value" --no-fail-on-empty-changeset ||
    {
      explain_failure
      die 'The page was not changed. If this was the first time, run "remove" before you try again.'
    }
}

# Without the plan the page still works, but AWS bills its firewall every hour.
check_plan() {
  local plan
  plan="$(aws pricing-plan-manager get-subscription --region "$region" \
    --arn "$(output Plan)" --query 'subscription.[planTier, status]' --output text |
    tr '\t' ' ')" || plan='unknown'
  printf 'Plan       %s\n' "$plan"
  [[ "$plan" == 'FREE ACTIVE' || "$plan" == 'FREE SYNC_IN_PROGRESS' ]] ||
    printf 'demo: The Free plan does not look active. Check it in the CloudFront console, because without it AWS charges about 5 dollars a month for the firewall. "remove" ends every cost.\n' >&2
}

publish() {
  need aws curl git npm
  [[ -d "$frontend/node_modules" ]] ||
    die 'The frontend packages are missing. Run "make install" first.'
  [[ -z "$(git -C "$frontend" status --porcelain -- .)" ]] ||
    die 'frontend/ has uncommitted changes. Commit them first, so that what is online matches a commit.'
  local commit
  commit="$(git -C "$frontend" rev-parse HEAD)"

  announce "Publishes the page from commit ${commit:0:7}. Anyone with the address can open it."
  # Browsers keep real tasks for this page, so unfinished work must not reach it by accident.
  git -C "$frontend" merge-base --is-ancestor "$commit" origin/main 2>/dev/null ||
    confirm 'This commit is not on origin/main. Publish it anyway?'
  if ! exists; then
    printf 'This creates a private bucket, a CloudFront page with its firewall, and the Free plan.\n'
    printf 'Price: 0 dollars a month, also if many people open it, and less than a cent for uploads.\n'
    printf 'The address is new, and a browser keeps a separate board for every address. To move a board,\nuse Manage: Export at the old address, Import at the new one.\n'
    confirm 'Create it?'
  fi

  work="$(mktemp -d)"
  trap 'rm -rf "$work"' EXIT
  (cd "$frontend" && npm run --silent build:demo -- --outDir "$work/site" --logLevel warn) ||
    die 'The page could not be built. Nothing was changed.'
  local script
  script="$(grep -o -m 1 'index-[^"]*\.js' "$work/site/index.html")" ||
    die 'The build produced no page. Nothing was changed.'

  deploy true
  local bucket address
  bucket="$(output Bucket)"
  address="$(output Address)"
  # The page comes last, so that it never points to a file that is not there yet. Only
  # the "index-" files get a new name when they change, so only they are kept for long.
  {
    aws s3 sync --region "$region" --only-show-errors "$work/site" "s3://$bucket" \
      --exclude '*' --include 'index-*' --cache-control 'public, max-age=31536000, immutable' &&
      aws s3 sync --region "$region" --only-show-errors "$work/site" "s3://$bucket" \
        --exclude 'index*' --cache-control 'public, max-age=3600' &&
      aws s3 cp --region "$region" --only-show-errors "$work/site/index.html" "s3://$bucket/index.html" \
        --cache-control no-cache --content-type 'text/html; charset=utf-8' --metadata "commit=$commit" &&
      aws s3 sync --region "$region" --only-show-errors --delete --size-only "$work/site" "s3://$bucket"
  } || die 'The upload did not finish. Run "publish" again.'

  local attempt
  for attempt in {1..40}; do
    if [[ "$(curl --fail --silent --max-time 10 "$address/")" == *"$script"* ]]; then
      printf '\nOnline     %s\n' "$address"
      check_plan
      return
    fi
    [[ "$attempt" == 1 ]] && printf 'Waiting for the new page to answer...\n'
    sleep 3
  done
  die "The files are in place, but $address does not show them yet. Try the address again in a few minutes."
}

status() {
  need aws
  announce 'Flowboard in the browser.'
  exists || die 'Nothing is online. "publish" creates it.'
  local state
  state="$(enabled)" || true
  case "$state" in
    true) state=on ;;
    false) state=off ;;
    *) state=unknown ;;
  esac
  printf 'Address    %s\nPage       %s\n' "$(output Address)" "$state"
  printf 'Published  %s\n' "$(aws s3api head-object --region "$region" \
    --bucket "$(output Bucket)" --key index.html \
    --query "join(' ', [Metadata.commit, to_string(LastModified)])" --output text 2>/dev/null ||
    echo 'unknown, or nothing yet')"
  check_plan
}

switch() {
  need aws
  announce "Turns the page $1. This takes some minutes."
  exists || die 'Nothing is online. "publish" creates it.'
  deploy "$2"
  printf 'The page is %s.\n' "$1"
}

remove() {
  need aws
  announce 'Deletes the page, its address and everything created for it. Nobody can then open the tasks that browsers keep for that address, so export them first. "off" only hides the page.'
  exists || die 'There is nothing to delete.'
  confirm 'Delete it?'
  # CloudFormation refuses an update or a delete while it is working on the stack, so a
  # removal started after an interrupted one waits for that to finish first.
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
    # CloudFront deletes only a page that is off. A stack that never got ready has no
    # page to turn off; one in DELETE_FAILED can still be updated, so its page is
    # turned off here too.
    if [[ "$state" == @(CREATE|UPDATE|UPDATE_ROLLBACK)_COMPLETE || "$state" == DELETE_FAILED ]] &&
      [[ "$(enabled)" != false ]]; then
      printf 'Turning the page off first. This takes some minutes.\n'
      {
        aws cloudformation update-stack --region "$region" --stack-name "$stack" --output text \
          --use-previous-template --parameters ParameterKey=Enabled,ParameterValue=false >/dev/null &&
          aws cloudformation wait stack-update-complete --region "$region" --stack-name "$stack"
      } || die 'Turning the page off did not finish, and nothing was deleted. Run "remove" again.'
    fi
    local bucket
    bucket="$(output Bucket)"
    # It is gone already if an earlier removal stopped half-way.
    ! aws s3api head-bucket --region "$region" --bucket "$bucket" >/dev/null 2>&1 ||
      aws s3 rm --region "$region" --only-show-errors --recursive "s3://$bucket"
    aws cloudformation delete-stack --region "$region" --stack-name "$stack"
    printf 'Deleting. CloudFront needs some minutes.\n'
    aws cloudformation wait stack-delete-complete --region "$region" --stack-name "$stack" ||
      {
        explain_failure
        # CloudFront's guide says that a Free plan ends at once, CloudFormation's that
        # every plan runs to the end of the month. Until it ends, AWS keeps the page.
        die 'Some of it is still there. Run "remove" again in a few minutes. If AWS keeps the plan until the end of the month, run it again then, because after that the firewall costs about 5 dollars a month.'
      }
  fi
  printf 'The page is deleted.\n'
  local left
  left="$(aws resourcegroupstaggingapi get-resources --region "$region" \
    --tag-filters "Key=Project,Values=$tag_value" \
    --query 'ResourceTagMappingList[].ResourceARN' --output text)" ||
    die 'AWS did not say if anything else is left.'
  [[ -z "$left" ]] || printf 'AWS still lists: %s\n' "$left"
}

case "${1:-}" in
  publish) publish ;;
  status) status ;;
  on) switch on true ;;
  off) switch off false ;;
  remove) remove ;;
  -h | --help | help) usage ;;
  *)
    usage >&2
    exit 2
    ;;
esac
