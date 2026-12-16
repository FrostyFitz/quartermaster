#!/usr/bin/env bash
# tests/fm-spawn-otel.test.sh - a Claude worker launched while OpenTelemetry is
# configured starts with the Claude Code telemetry environment, and any other
# launch starts with none of it.
#
# Like tests/fm-spawn-compact-adviser-disable.test.sh, the assertions never read
# bin/fm-spawn.sh's source: they drive the real spawn against a fake pane and a
# real isolated git worktree, then EXECUTE the launch command the pane received
# with the harness binary replaced by a probe that prints the OTEL environment it
# started with. docs/configuration.md owns the setup contract.
set -u

# shellcheck source=tests/fixtures.sh
. "$(dirname "${BASH_SOURCE[0]}")/fixtures.sh"

TMP_ROOT=$(fm_test_tmproot fm-spawn-otel)
SECRET=SECRETHEADERVALUE987

# make_case <name> <harness> <id>: sets CASE_DIR HOME_DIR PROJ_DIR WT_DIR FAKEBIN_DIR LAUNCH_LOG PANE_LOG.
make_case() {
  local name=$1 harness=$2 id=$3
  CASE_DIR="$TMP_ROOT/$name"
  HOME_DIR="$CASE_DIR/qm-home-$name"
  PROJ_DIR="$CASE_DIR/project"
  WT_DIR="$CASE_DIR/wt"
  LAUNCH_LOG="$CASE_DIR/launch.log"
  PANE_LOG="$CASE_DIR/pane.log"
  FAKEBIN_DIR=$(fm_test_make_spawn_fakebin "$CASE_DIR/fake")
  fm_test_spawn_home "$HOME_DIR" "$harness"
  fm_git_worktree "$PROJ_DIR" "$WT_DIR" "wt-$name"
  fm_test_spawn_brief "$HOME_DIR" "$id"
}

# Probe: print every telemetry variable the agent started with, sorted.
install_probe() {  # <fakebin> <harness>
  cat > "$1/$2" <<'SH'
#!/bin/sh
env | grep -E '^(CLAUDE_CODE_ENABLE_TELEMETRY|OTEL_)' | sort
exit 0
SH
  chmod +x "$1/$2"
}

# Spawn, then execute the emitted launch in a synthetic pane shell that holds
# none of the telemetry variables (the ambient environment is cleared).
spawn_and_probe() {  # <id> <harness> [env assignments for the spawn...]
  local id=$1 harness=$2 out status preamble launch
  shift 2
  : > "$LAUNCH_LOG"
  : > "$PANE_LOG"
  # shellcheck disable=SC2016 # the script text expands in the child shell
  out=$(env "$@" FM_FAKE_LAUNCH_LOG="$LAUNCH_LOG" FM_FAKE_PANE_LOG="$PANE_LOG" bash -c '
    . "$1/tests/fixtures.sh"; shift
    fm_test_run_spawn "$@"' _ "$ROOT" "$HOME_DIR" "$WT_DIR" "$FAKEBIN_DIR" "$id" "$PROJ_DIR" --mode no-mistakes --yolo off)
  status=$?
  expect_code 0 "$status" "$harness spawn should succeed: $out"
  install_probe "$FAKEBIN_DIR" "$harness"
  launch=$(cat "$LAUNCH_LOG")
  preamble=$(grep '^export ' "$PANE_LOG")
  env -i HOME="$TMP_ROOT/pane-home" PATH="$FAKEBIN_DIR:$PATH" TERM=xterm TMUX=synthetic-pane \
    FM_HOME="$HOME_DIR" /bin/sh -c "$preamble
$launch"
}

test_claude_worker_gets_the_telemetry_environment() {
  local seen
  make_case configured claude otel-a1
  printf 'OTEL_EXPORTER_OTLP_HEADERS=api-key=%s\n' "$SECRET" > "$HOME_DIR/.env"
  seen=$(spawn_and_probe otel-a1 claude \
    OTEL_EXPORTER_OTLP_ENDPOINT=http://collector.invalid:4318 \
    OTEL_EXPORTER_OTLP_PROTOCOL=http/protobuf \
    OTEL_RESOURCE_ATTRIBUTES=deployment.environment=prod) \
    || fail "the emitted launch failed to run"
  assert_equals "CLAUDE_CODE_ENABLE_TELEMETRY=1
OTEL_EXPORTER_OTLP_ENDPOINT=http://collector.invalid:4318
OTEL_EXPORTER_OTLP_HEADERS=api-key=$SECRET
OTEL_EXPORTER_OTLP_PROTOCOL=http/protobuf
OTEL_METRICS_EXPORTER=otlp
OTEL_RESOURCE_ATTRIBUTES=deployment.environment=prod,quartermaster.home=qm-home-configured,quartermaster.project=project,quartermaster.task_kind=ship" "$seen" \
    "a configured Claude worker must start with exactly the telemetry settings, resource attributes naming home, project and kind, and no prompt or tool-content logging"
  assert_no_grep "$SECRET" "$PANE_LOG" "the headers must never be typed into the pane"
  pass "a configured Claude worker starts with the telemetry environment, and the headers stay out of the pane"
}

test_unconfigured_worker_gets_nothing() {
  local seen
  make_case unconfigured claude otel-b1
  seen=$(spawn_and_probe otel-b1 claude) || fail "the emitted launch failed to run"
  assert_equals "" "$seen" "an unconfigured spawn must add no telemetry variable"
  pass "an unconfigured spawn adds no telemetry environment"
}

test_other_harnesses_get_nothing() {
  local seen
  make_case codex codex otel-c1
  seen=$(spawn_and_probe otel-c1 codex OTEL_EXPORTER_OTLP_ENDPOINT=http://collector.invalid:4318) \
    || fail "the emitted launch failed to run"
  assert_equals "" "$seen" "only Claude Code workers get the telemetry environment"
  pass "a configured spawn of another harness adds no telemetry environment"
}

fm_test_run \
  test_claude_worker_gets_the_telemetry_environment \
  test_unconfigured_worker_gets_nothing \
  test_other_harnesses_get_nothing
