.PHONY: install build build-backend build-frontend openapi-check test lint format format-check e2e validate-infra check-roadmap docs-check test-worktree verify verify-parts merge-check hooks ws-new ws-review ws-list ws-rm

ws-new:
	@test -n "$(SLUG)" || { echo "SLUG is required (make ws-new SLUG=<slug>)" >&2; exit 1; }
	@./scripts/worktree.sh new "$(SLUG)" $(if $(SLOT),--slot "$(SLOT)",) $(WS_FLAGS)

ws-review:
	@test -n "$(SLUG)" || { echo "SLUG is required (make ws-review SLUG=<slug> SHA=<sha>)" >&2; exit 1; }
	@test -n "$(SHA)" || { echo "SHA is required (make ws-review SLUG=<slug> SHA=<sha>)" >&2; exit 1; }
	@./scripts/worktree.sh review "$(SLUG)" "$(SHA)" $(if $(SLOT),--slot "$(SLOT)",) $(WS_FLAGS)

ws-list:
	@./scripts/worktree.sh list

ws-rm:
	@test -n "$(SLUG)" || { echo "SLUG is required (make ws-rm SLUG=<slug>)" >&2; exit 1; }
	@./scripts/worktree.sh rm "$(SLUG)"

# Trial-merges the committed branch into a freshly fetched origin/main.
merge-check:
	@./scripts/worktree.sh merge-check

# The setting is shared by every worktree; branches without .githooks/ skip it.
hooks:
	@current=$$(git config --get core.hooksPath || true); \
	if [ -z "$$current" ]; then \
		git config core.hooksPath .githooks && echo "Enabled .githooks (pre-push merge check)"; \
	elif [ "$$current" != .githooks ]; then \
		echo "warning: core.hooksPath is $$current; the pre-push merge check is not active" >&2; \
	fi

install: hooks
	cd backend && npm ci
	cd frontend && npm ci

build: build-backend build-frontend

build-backend:
	cd backend && npm run build

build-frontend:
	cd frontend && npm run build

# Builds the backend with the Nest CLI plugin before checking its HTTP document.
openapi-check:
	cd backend && npm run openapi:check

test:
	cd backend && npm test
	cd frontend && npm test

lint:
	cd backend && npm run lint
	cd frontend && npm run lint

format:
	cd backend && npm run format
	cd frontend && npm run format

format-check:
	cd backend && npm run format:check
	cd frontend && npm run format:check

e2e:
	cd frontend && npm run test:e2e

validate-infra:
	docker compose --env-file .env.example config --quiet

check-roadmap:
	node --test scripts/check-roadmap.test.mjs
	node scripts/check-roadmap.mjs

docs-check:
	node --test scripts/check-doc-facts.test.mjs
	node scripts/check-doc-facts.mjs --strict

test-worktree:
	node --test scripts/worktree.test.mjs

# The parts do not depend on each other, so they run side by side. Each part's
# output is printed in one piece where Make supports it.
VERIFY_JOBS ?= 4
verify:
	@$(MAKE) --no-print-directory -j$(VERIFY_JOBS) \
		$(if $(filter output-sync,$(.FEATURES)),--output-sync=target) verify-parts

verify-parts: check-roadmap docs-check test-worktree format-check lint openapi-check build-frontend test validate-infra
