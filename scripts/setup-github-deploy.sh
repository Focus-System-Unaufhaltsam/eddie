#!/usr/bin/env bash
# Einmalig in der Google Cloud Shell von mg-challenge ausführen (kostenlos, kein Tarifwechsel).
# Legt einen schlüssellosen Zugang für GitHub Actions an (Workload Identity Federation):
# - Dienstkonto gh-firestore-rules mit NUR der Rolle "Firebase Rules Admin"
# - nur das Repo Focus-System-Unaufhaltsam/eddie darf es nutzen,
#   und nur von main oder von Tags rules-deploy-* / rules-check-*
# Es wird kein Schlüssel erzeugt oder heruntergeladen.
set -euo pipefail
PROJECT=mg-challenge
REPO=Focus-System-Unaufhaltsam/eddie
SA=gh-firestore-rules
gcloud config set project "$PROJECT"
gcloud services enable iamcredentials.googleapis.com sts.googleapis.com firebaserules.googleapis.com
PN=$(gcloud projects describe "$PROJECT" --format='value(projectNumber)')

gcloud iam service-accounts describe "$SA@$PROJECT.iam.gserviceaccount.com" >/dev/null 2>&1 \
  || gcloud iam service-accounts create "$SA" --display-name="GitHub: Firestore-Regeln (eddie)"
gcloud projects add-iam-policy-binding "$PROJECT" --condition=None \
  --member="serviceAccount:$SA@$PROJECT.iam.gserviceaccount.com" --role=roles/firebaserules.admin >/dev/null

gcloud iam workload-identity-pools describe github --location=global >/dev/null 2>&1 \
  || gcloud iam workload-identity-pools create github --location=global --display-name="GitHub Actions"
gcloud iam workload-identity-pools providers describe eddie --location=global --workload-identity-pool=github >/dev/null 2>&1 \
  || gcloud iam workload-identity-pools providers create-oidc eddie --location=global --workload-identity-pool=github \
       --display-name="Repo eddie" --issuer-uri="https://token.actions.githubusercontent.com" \
       --attribute-mapping="google.subject=assertion.sub,attribute.repository=assertion.repository,attribute.ref=assertion.ref" \
       --attribute-condition="assertion.repository=='$REPO' && (assertion.ref=='refs/heads/main' || assertion.ref.startsWith('refs/tags/rules-deploy-') || assertion.ref.startsWith('refs/tags/rules-check-'))"

gcloud iam service-accounts add-iam-policy-binding "$SA@$PROJECT.iam.gserviceaccount.com" \
  --role=roles/iam.workloadIdentityUser \
  --member="principalSet://iam.googleapis.com/projects/$PN/locations/global/workloadIdentityPools/github/attribute.repository/$REPO" >/dev/null

echo "FERTIG. Projektnummer: $PN"
