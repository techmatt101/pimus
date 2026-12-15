#!/bin/sh
# Runs inside the toolbox container before every command.
set -eu

# Keys mounted from Windows read as world-writable, which ssh refuses, so the
# container works from private copies. Host keys learned here are written back
# to the computer's own known_hosts.
mkdir -p /root/.ssh
chmod 700 /root/.ssh
if [ -d /host-ssh ]; then
    for key in /host-ssh/id_*; do
        [ -f "$key" ] || continue
        cp "$key" "/root/.ssh/${key##*/}"
        case "$key" in
            *.pub) chmod 644 "/root/.ssh/${key##*/}" ;;
            *) chmod 600 "/root/.ssh/${key##*/}" ;;
        esac
    done
    touch /host-ssh/known_hosts
fi
cat > /root/.ssh/config <<'CONFIG'
Host *
    UserKnownHostsFile /host-ssh/known_hosts
CONFIG
chmod 600 /root/.ssh/config

# The repository is mounted from a computer whose owner is not root.
git config --global --add safe.directory /work

exec "$@"
