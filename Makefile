.PHONY: install build test lint format format-check e2e validate-infra verify

install:
	cd backend && npm ci
	cd frontend && npm ci

build:
	cd backend && npm run build
	cd frontend && npm run build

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
	docker compose config --quiet

verify: format-check lint build test validate-infra
