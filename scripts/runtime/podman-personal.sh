#!/bin/sh
# The installed copy lives alongside the private verified engine and configuration.
set -eu
root=$(CDPATH= cd -- "$(dirname -- "$0")" && /bin/pwd -P)
export XDG_CONFIG_HOME="$root/state/config"
export XDG_DATA_HOME="$root/state/data"
export XDG_CACHE_HOME="$root/state/cache"
export XDG_RUNTIME_DIR="$root/state/run"
export CONTAINERS_CONF="$root/containers.conf"
export CONTAINERS_MACHINE_PROVIDER=applehv
exec "$root/engine/bin/podman" "$@"
