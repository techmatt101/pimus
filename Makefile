.DEFAULT_GOAL := help

ANSIBLE_CONFIG := $(CURDIR)/ansible/ansible.cfg
export ANSIBLE_CONFIG

# Every target that contacts a Pi runs against all of them. Name one - or a
# comma-separated few - to work on a single amp:
#
#   make provision LIMIT=kitchen-amp
#   make deploy-controller LIMIT=office-amp,bedroom-amp
LIMIT ?=
ANSIBLE_LIMIT := $(if $(LIMIT),--limit $(LIMIT),)

# The e2e tools' Python, with the numpy the echo-canceller analysis needs; the
# Pi gets numpy from apt, this computer from tools/e2e/requirements.txt. The
# copy of the requirements inside the venv records what it was built from, so
# changing the pins rebuilds it.
E2E_VENV := tools/e2e/.venv

# Run make from a POSIX shell: Terminal on macOS, Git Bash on Windows. Windows'
# python3 is the Microsoft Store's placeholder, and a venv keeps its
# interpreter in Scripts there.
ifeq ($(OS),Windows_NT)
PYTHON := python
E2E_PYTHON := $(E2E_VENV)/Scripts/python.exe
else
PYTHON := python3
E2E_PYTHON := $(E2E_VENV)/bin/python
endif

# Ansible and the checks that need Linux run in one pinned Docker image on
# macOS and Windows alike (tools/toolbox), so Docker Desktop must be running.
TOOLBOX := node tools/toolbox/run.mjs

.PHONY: help install build remote-install icons cad update-versions playground playground-check dev provision deploy-controller check test verify doctor e2e tune listen firmware

help:
	@awk 'BEGIN {FS = ":.*## "; printf "Usage: make <target>\n\n"} /^[a-zA-Z_-]+:.*## / {printf "  %-12s %s\n", $$1, $$2}' $(MAKEFILE_LIST)

install: $(E2E_VENV)/requirements.txt ## Install control computer dependencies (toolbox image, Node workspace, e2e venv)
	pnpm install --frozen-lockfile
	$(TOOLBOX) true

$(E2E_VENV)/requirements.txt: tools/e2e/requirements.txt
	$(PYTHON) -m venv $(E2E_VENV)
	$(E2E_PYTHON) -m pip install --quiet --disable-pip-version-check -r tools/e2e/requirements.txt
	cp tools/e2e/requirements.txt $@

# The Pi never compiles anything; this produces the modules Ansible copies.
# Install the toolchain on demand so a fresh clone can build without make install.
# tsc emits one .mjs per source, which is what the tests import and what the
# playground compiles against. The bundler then rolls that output into the three
# files a Pi is actually sent - core, deck addon, and what they share - and
# fails the build if deck code or its optional packages reach the core.
build: ## Compile and bundle the TypeScript controller to apps/controller/dist
	[ -d apps/controller/node_modules ] && [ -d node_modules/esbuild ] || pnpm install --frozen-lockfile
	pnpm --filter pimus-controller build
	node tools/bundle-controller.mjs

REMOTE_APPLICATIONS_DIR ?= /Applications
# Windows sets OS=Windows_NT in every shell. make may run this recipe with cmd
# there (it does when no sh is on PATH), so that branch is one plain command.
ifeq ($(OS),Windows_NT)
remote-install: ## Rebuild, install, and open Pimus Remote on this Mac or Windows PC
	powershell.exe -NoProfile -ExecutionPolicy Bypass -File apps/remote-companion/install-windows.ps1
else
remote-install:
	@[ "$$(uname -s)" = Darwin ] || { echo "make remote-install requires macOS or Windows" >&2; exit 1; }
	lockf -k -t 0 "$(REMOTE_APPLICATIONS_DIR)/.pimus-remote-install.lock" sh apps/remote-companion/install-macos.sh "$(REMOTE_APPLICATIONS_DIR)"
endif

# Rewrites the committed icon set from only the icons listed in
# tools/generate-icons.mjs, read from the @hugeicons/core-free-icons
# devDependency. Needed only when adding an icon, never to build, test, or
# deploy; the icon package is installed on this computer and never on the Pi.
icons: ## Regenerate the Stream Deck icon set from Hugeicons
	[ -d node_modules/@hugeicons/core-free-icons ] || pnpm install --frozen-lockfile
	node tools/generate-icons.mjs

# Rewrites everything generated in one case folder from its case.py: the STLs
# and STEP in models/ (which runs its fit checks first), the pictures in
# images/, and the Bambu Studio project in models/, which is only written if
# the plate slices with no warnings and no supports. Needs uv, and Bambu
# Studio installed. CASE names the folder; the office amp case is the default,
# and `make cad CASE=cad/respeaker-lite` rebuilds the microphone stand.
CASE ?= cad/raspberry-pi-4-model-b-hifiberry-dac2-adc-pro-aamp60
cad: ## Rebuild a printed case (CASE=cad/<folder>, default the office amp): STLs, pictures, print project
	uv run $(CASE)/case.py
	uv run tools/cad/render.py $(CASE)
	$(PYTHON) tools/cad/plate.py $(CASE)

# Every upstream is pinned: release versions in the inventory, and a commit
# plus checksums (generated into the role's vars/main.yml) for xvf_host, whose
# upstream publishes no releases. This refreshes them all to the latest;
# review the diff, run `make test`, then provision to roll the Pi forward.
# The microphone array's firmware is the exception: its images are checksummed
# here, but the pins in respeaker_firmware_versions only move by hand (see
# "firmware").
update-versions: ## Refresh every upstream version pin and checksum to the latest
	node tools/update-versions.mjs

# Development only. Runs the real controller against fake hardware and fake
# services, with the Stream Deck drawn in a browser; it never contacts the Pi.
playground: ## Run the controller locally with a fake Stream Deck in a browser
	[ -d tools/playground/node_modules ] || pnpm install --frozen-lockfile
	pnpm --filter pimus-playground start

# The exiting counterpart to "playground": type-checks the fakes against the
# controller sources without starting the server, so it can follow "make test".
playground-check: ## Type-check the playground against the controller sources
	[ -d tools/playground/node_modules ] || pnpm install --frozen-lockfile
	pnpm --filter pimus-playground typecheck

# Recompiles on every save, restarts the playground, and reloads the browser.
dev: ## Run the playground with live reload while you edit the controller
	[ -d tools/playground/node_modules ] || pnpm install --frozen-lockfile
	pnpm --filter pimus-playground dev

provision: build ## Configure every Pi and reboot when boot settings change
	$(TOOLBOX) ansible-playbook ansible/playbooks/site.yml $(ANSIBLE_LIMIT)

# Runs preflight and the controller's own tasks under the UPDATING announcement,
# leaving the audio stack playing, so it needs a Pi that has already completed
# a full "make provision" at least once.
deploy-controller: build ## Rebuild and push only the controller to a provisioned Pi
	$(TOOLBOX) ansible-playbook ansible/playbooks/controller.yml $(ANSIBLE_LIMIT)

check: build ## Run an Ansible dry run (hardware/service tasks may be skipped)
	$(TOOLBOX) ansible-playbook ansible/playbooks/site.yml --check --diff $(ANSIBLE_LIMIT)

test: build $(E2E_VENV)/requirements.txt ## Run local source and Ansible checks without contacting the Pi
	@# The playground compiles the controller's sources and so must resolve the
	@# same packages; without this nothing would notice the two pins drifting.
	@# The deck-only packages are optional in the controller so a deck-less Pi
	@# never installs them, but the playground always draws, so it pins all of
	@# them as plain dependencies and both maps are compared against it.
	@$(PYTHON) -c 'import json,sys; m=json.load(open("apps/controller/package.json")); c={**m["dependencies"], **m["optionalDependencies"]}; p=json.load(open("tools/playground/package.json"))["dependencies"]; d=sorted(k for k,v in c.items() if p.get(k)!=v); sys.exit(f"tools/playground pins different versions than apps/controller: {d}" if d else 0)'
	$(PYTHON) -m compileall -q apps/audio-manager/src apps/audio-inputs/src apps/epaper/src tools/e2e/selftest libs/audio-common/src
	@# Strict pyright is the audio manager's type check; the daemon runs on
	@# Bookworm's Python 3.11, so that is the version it checks against.
	pnpm exec pyright --project apps/audio-manager
	pnpm exec pyright --project apps/audio-inputs
	pnpm exec pyright --project apps/epaper
	@# The self-test is checked against its own venv (numpy for the tuning
	@# analysis) and the Pi's Python 3.13, which numpy 2's stubs need.
	pnpm exec pyright --project tools/e2e
	$(PYTHON) -m compileall -q ansible/roles/smartamp/files/smartamp_lva.py ansible/roles/smartamp/files/smartamp_ha_device.py ansible/roles/smartamp/files/smartamp_deck_firmware.py ansible/roles/smartamp/files/smartamp_lite_control.py ansible/roles/smartamp/files/uac2-names/build.py
	$(TOOLBOX) python -m unittest discover -s apps/audio-manager/test
	$(TOOLBOX) python -m unittest discover -s apps/audio-inputs/test
	$(TOOLBOX) python -m unittest discover -s apps/epaper/test
	$(TOOLBOX) python -m unittest discover -s tools/e2e/test
	node --test $$(find apps/controller/dist/test -name '*.test.mjs' | sort)
	@# The tests import the tsc modules; the Pi runs the bundle, so check that
	@# artifact too. The entry can only be parsed - importing it would load
	@# /etc/smartamp/controller.json and start the daemon - while the deck bundle
	@# is imported outright, which is what proves it links and finds the font
	@# beside it. A font path that resolves to nothing registers nothing without
	@# raising, and the deck then draws blank labels, so assert the family.
	@# This is the one check that needs the deck's optional packages installed here.
	node --check apps/controller/dist/bundle/index.mjs
	cd apps/controller && node --input-type=module -e "import assert from 'node:assert/strict'; await import('./dist/bundle/streamdeck/control-surface.mjs'); const {GlobalFonts} = await import('@napi-rs/canvas'); assert.ok(GlobalFonts.families.some((f) => f.family === 'Deck'), 'the bundled font did not register')"
	@# The role's shell scripts are plain files (values injected via their unit's
	@# Environment=), so unlike the .j2 templates they can be statically checked.
	$(TOOLBOX) sh -c 'shellcheck ansible/roles/smartamp/files/scripts/*.sh'
	$(TOOLBOX) ansible-playbook ansible/playbooks/site.yml --syntax-check
	$(TOOLBOX) ansible-playbook ansible/playbooks/controller.yml --syntax-check
	$(TOOLBOX) ansible-playbook ansible/playbooks/firmware.yml --syntax-check

verify: test ## Run local checks, then inspect the configured Pi
	$(TOOLBOX) ansible-playbook ansible/playbooks/verify.yml $(ANSIBLE_LIMIT)

doctor: ## Run the diagnostic report on the Pi
	$(TOOLBOX) ansible smartamp $(ANSIBLE_LIMIT) -b -a smartamp-doctor

# The end-to-end run: the on-demand self-test on each Pi over SSH, then the
# checks only this computer can make - playing into the USB-C sound card,
# firing a Home Assistant event, announcing through the voice satellite, and
# streaming to the Sendspin player. Needs HOME_ASSISTANT_TOKEN in the
# environment for the Home Assistant parts and sox for the USB one; see
# docs/e2e.md. Extra flags go in E2E_ARGS, e.g. E2E_ARGS="--restart --reboot".
E2E_ARGS ?=
e2e: ## Run the hardware self-test on the Pi and the checks driven from here
	node tools/e2e/src/e2e.mjs $(if $(LIMIT),--limit $(LIMIT),) $(E2E_ARGS)

# Measures the echo canceller inside one amp's microphone array and prints the
# host_vars values that place and scale its reference: the DSP's delay and
# gain registers and the amplifier's output headroom (docs/e2e.md), then what
# the canceller does with its reference, which is all a ReSpeaker Lite's run
# is. It plays bursts of loud noise over about six minutes and reboots the
# array's DSP, so it refuses to run without LIMIT naming one unit. Extra flags go in TUNE_ARGS, e.g.
# TUNE_ARGS="--skip-verify" or TUNE_ARGS="--apply".
TUNE_ARGS ?=
tune: ## Measure one amp's echo canceller and recommend its tuning (loud; LIMIT=<unit> required)
	@[ -n "$(LIMIT)" ] || { echo "make tune plays loud noise in the room: name one unit, e.g. make tune LIMIT=office-amp"; exit 2; }
	node tools/e2e/src/tune.mjs --limit $(LIMIT) $(TUNE_ARGS)

# Measures how well one amp hears a talker over its own music: this computer
# plays recorded speech and wake phrases from a second loudspeaker (SPEAKER, an
# output of this computer, placed where a person would stand) while the amp
# plays stereo music, and the Pi compares a microphone before the echo
# canceller with what the assistant hears and counts the wakes (docs/e2e.md).
# About six minutes, as loud as the music level it tests, and macOS only (say,
# ffmpeg). Extra flags go in LISTEN_ARGS, e.g. LISTEN_ARGS="--levels 40,60" or
# LISTEN_ARGS="--only quiet" to set the loudspeaker's volume first.
# LISTEN_ARGS="--ladder --tts elevenlabs" is the wake phrase over mono and
# stereo music at rising levels, twenty minutes, with the clips this
# repository carries; --withhold-reference repeats a run without the echo
# reference, which is what the canceller is worth.
LISTEN_ARGS ?=
SPEAKER ?=
listen: ## Measure how one amp hears speech over its music (audible; LIMIT=<unit> SPEAKER=<output> required)
	@[ -n "$(LIMIT)" ] || { echo "make listen plays speech and music in one room: name one unit, e.g. make listen LIMIT=office-amp SPEAKER=\"External Headphones\""; exit 2; }
	node tools/e2e/src/listen.mjs --limit $(LIMIT) $(if $(SPEAKER),--speaker "$(SPEAKER)",) $(LISTEN_ARGS)

# Flashes one amp's microphone array - an XVF3800 or a ReSpeaker Lite - to the
# firmware its inventory pins (respeaker_firmware_version), from the image
# make update-versions checksummed. Provisioning and the doctor only report a
# mismatch; this is the one command that changes it. The array reboots, the
# voice assistant (and on an XVF3800 the controller) is stopped while it
# flashes, and an XVF3800's echo-canceller values then belong to the firmware
# it used to run, so make tune follows. That is why it refuses to run without
# LIMIT naming one unit. Nothing here flashes a Stream Deck: Elgato updates
# one only through its own app.
firmware: ## Flash one amp's microphone array to its pinned firmware (LIMIT=<unit> required)
	@[ -n "$(LIMIT)" ] || { echo "make firmware flashes one microphone array and is followed by make tune: name one unit, e.g. make firmware LIMIT=office-amp"; exit 2; }
	$(TOOLBOX) ansible-playbook ansible/playbooks/firmware.yml --limit $(LIMIT)
