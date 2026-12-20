#!/usr/bin/env bash
# Firestore rules for mg-challenge via the Firebase Rules REST API.
# Needs an access token from gcloud (GitHub Actions: Workload Identity Federation, no stored key).
#   scripts/firestore-rules.sh backup  <out-file>   save the live rules
#   scripts/firestore-rules.sh guard   <live-file>  abort if the live rules protect a path that firestore.rules drops
#   scripts/firestore-rules.sh deploy               publish firestore.rules (Firestore only, nothing else)
set -euo pipefail
PROJECT="${FIREBASE_PROJECT:-mg-challenge}"
API="https://firebaserules.googleapis.com/v1/projects/${PROJECT}"
RELEASE="projects/${PROJECT}/releases/cloud.firestore"
TOKEN="$(gcloud auth print-access-token)"
call() { curl -fsS -H "Authorization: Bearer ${TOKEN}" -H 'Content-Type: application/json' "$@"; }

case "${1:-}" in
  backup)
    out="${2:?out file}"
    ruleset="$(call "${API}/releases/cloud.firestore" | jq -r '.rulesetName')"
    call "https://firebaserules.googleapis.com/v1/${ruleset}" | jq -r '.source.files[0].content' > "${out}"
    echo "${ruleset}" > "${out}.ruleset"
    echo "::notice title=Backup::Live-Regeln gesichert (${ruleset}, $(wc -l < "${out}") Zeilen)"
    ;;
  guard)
    live="${2:?live file}"
    paths() { grep -oE 'match /[^ {]+(\{[^}]+\})?' "$1" | sed -E 's/\{[^}]+\}/{}/g' | sort -u; }
    missing="$(comm -23 <(paths "${live}") <(paths firestore.rules) || true)"
    if [ -n "${missing}" ]; then
      echo "::error title=Guard::Live-Regeln enthalten Pfade, die firestore.rules nicht mehr hat: $(echo "${missing}" | tr '\n' ' ')"
      exit 1
    fi
    echo "::notice title=Guard::Alle live geschützten Pfade sind in firestore.rules enthalten"
    ;;
  deploy)
    body="$(jq -n --rawfile c firestore.rules '{source:{files:[{name:"firestore.rules",content:$c}]}}')"
    ruleset="$(call -X POST "${API}/rulesets" -d "${body}" | jq -r '.name')"
    call -X PATCH "${API}/releases/cloud.firestore" \
      -d "$(jq -n --arg n "${RELEASE}" --arg r "${ruleset}" '{release:{name:$n,rulesetName:$r}}')" > /dev/null
    echo "::notice title=Deploy::firestore.rules veröffentlicht als ${ruleset}"
    ;;
  *) echo "usage: $0 backup <file> | guard <file> | deploy" >&2; exit 2 ;;
esac
