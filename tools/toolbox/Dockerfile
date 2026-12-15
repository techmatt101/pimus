# The control computer's Linux toolbox: Ansible, and the checks that need
# Linux (the Python daemons' tests, shellcheck). tools/toolbox/run.mjs builds
# and runs it; nothing here is ever sent to a Pi.
FROM python:3.13.18-slim-trixie

# ansible-core imports cryptography's DSA support, which warns on every run.
ENV PYTHONWARNINGS="ignore:DSA is deprecated"

# openssh-client reaches the amps; git answers the build commit lookup in
# voice.yml; perl provides the shasum the Python package tasks hash with; jq is
# what the deployed shell scripts parse JSON with, and the audio-manager tests
# run those scripts.
RUN apt-get update \
    && apt-get install --yes --no-install-recommends openssh-client git perl jq shellcheck \
    && rm -rf /var/lib/apt/lists/*

COPY tools/toolbox/requirements.txt /toolbox/requirements.txt
COPY tools/e2e/requirements.txt /toolbox/e2e-requirements.txt
RUN pip install --no-cache-dir --disable-pip-version-check \
    -r /toolbox/requirements.txt -r /toolbox/e2e-requirements.txt

COPY ansible/requirements.yml /toolbox/ansible-requirements.yml
RUN ansible-galaxy collection install -r /toolbox/ansible-requirements.yml

COPY tools/toolbox/entrypoint.sh /toolbox/entrypoint.sh
ENTRYPOINT ["sh", "/toolbox/entrypoint.sh"]
WORKDIR /work
