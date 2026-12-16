#!/bin/sh
# Answers ssh keyboard-interactive prompts for the Adroit Monitor tunnel. Only Duo prompts are answered; anything else
# (password, key passphrase) exits non-zero so a wrong answer is never sent.
if printf '%s' "$1" | grep -qiE 'duo|passcode|two-factor|option'; then
  echo "${ADROIT_DUO_ANSWER:-push}"
  exit 0
fi
exit 1
