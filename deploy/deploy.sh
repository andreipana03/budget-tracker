#!/usr/bin/env bash
# Runs on the server. CI calls it as:  IMAGE_TAG=<git sha> bash deploy.sh
set -euo pipefail
cd "$(dirname "$0")"
: "${IMAGE_TAG:?IMAGE_TAG is required}"
export IMAGE_TAG
COMPOSE="docker compose -f docker-compose.prod.yml --env-file .env"

# 1. Back up the database before migrations run. Keep the last 10 backups.
mkdir -p backups
$COMPOSE exec -T postgres pg_dump -U budget -d budget_tracker -Fc \
  > "backups/db-$(date +%Y%m%d-%H%M%S)-${IMAGE_TAG:0:7}.dump"
ls -1t backups/*.dump | tail -n +11 | xargs -r rm --

# 2. Pull the new images.
$COMPOSE pull migrate api web

# 3. Restart. Compose runs migrate first; api starts only if migrate succeeds.
$COMPOSE up -d --no-build --remove-orphans

# 4. Record what is live, then remove old images.
echo "$IMAGE_TAG" > .last-deployed
docker image prune -f
