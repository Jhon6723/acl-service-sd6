#!/bin/sh
set -eu

: "${CANDIDATE_IMAGE:?}"

container=
cleanup() {
  status=$?
  trap - EXIT
  if [ -n "$container" ]; then
    if [ "$status" -ne 0 ]; then
      docker logs "$container" >&2 || true
    fi
    docker rm --force "$container" > /dev/null || true
  fi
  exit "$status"
}
trap cleanup EXIT
trap 'exit 1' HUP INT TERM

docker pull "$CANDIDATE_IMAGE"
# Only container loopback is available. No OCR server, secrets or host mounts.
container="$(docker run --detach --network none \
  --env OCR_API_URL=http://127.0.0.1:1 \
  "$CANDIDATE_IMAGE")"

attempt=0
while [ "$attempt" -lt 30 ]; do
  if [ "$(docker inspect --format '{{.State.Running}}' "$container")" != true ]; then
    echo 'ACL exited before becoming live' >&2
    exit 1
  fi
  if docker exec "$container" node healthcheck.cjs; then
    echo 'ACL image started and /health/live returned 200 up (network disabled)'
    exit 0
  fi
  attempt=$((attempt + 1))
  sleep 1
done

echo 'ACL liveness did not pass within 30 attempts' >&2
exit 1
