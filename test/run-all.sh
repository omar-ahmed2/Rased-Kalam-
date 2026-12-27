#!/usr/bin/env bash
# Every resilience scenario, end to end through the real /api/process-text
# handler against a mock SovereignEG + Gemini. One JSON line per scenario.
set -u
cd "$(dirname "$0")/.."
MOCK_PORT="${MOCK_PORT:-4599}"
MOCK_PORT="$MOCK_PORT" MOCK_BAD_KEY=key-one node test/mock-provider.mjs >/tmp/rased-mock.log 2>&1 &
MOCK_PID=$!
trap 'kill "$MOCK_PID" 2>/dev/null' EXIT
sleep 1
for s in s1_healthy s2_deepseek_500 s3_deepseek_slow s4_key_429 s5_key_401 s6_all_down s7_gemini_rescue s8_empty_completion s9_insights_chain s10_single_key_401; do
  MOCK_PORT="$MOCK_PORT" npx tsx test/run-scenario.ts "$s" 2>/dev/null
done
