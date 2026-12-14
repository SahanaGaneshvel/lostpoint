# Google Cloud setup commands (run by a human, not by an agent)

These create billable resources. Read each block, then run it yourself in a terminal with
`gcloud` signed in. Replace `PROJECT_ID` and `BUCKET` first. Everything is in `us-central1`
(free tier for e2-micro). Person B's task B1 covers the console parts (Firebase project,
Google + anonymous sign-in, budget alert).

```bash
PROJECT_ID=your-project-id
REGION=us-central1
ZONE=us-central1-a
BUCKET=${PROJECT_ID}-lostpoint
SA=lostpoint-vm@${PROJECT_ID}.iam.gserviceaccount.com
gcloud config set project $PROJECT_ID
```

## 1. APIs

```bash
gcloud services enable compute.googleapis.com firestore.googleapis.com storage.googleapis.com \
  speech.googleapis.com texttospeech.googleapis.com aiplatform.googleapis.com \
  bigquery.googleapis.com identitytoolkit.googleapis.com
```

## 2. Data stores (skip any that B already created)

```bash
gcloud firestore databases create --location=$REGION
gcloud storage buckets create gs://$BUCKET --location=$REGION --uniform-bucket-level-access
bq --location=US mk --dataset ${PROJECT_ID}:lostpoint
bq mk --table ${PROJECT_ID}:lostpoint.slide_stats \
  session_id:STRING,title:STRING,date:DATE,slide:INT64,slide_title:STRING,lost:INT64,got_it:INT64,present:INT64
```

## 3. Service account for the VM (no key files, ever)

```bash
gcloud iam service-accounts create lostpoint-vm --display-name="LostPoint VM"
for ROLE in roles/aiplatform.user roles/datastore.user roles/bigquery.dataEditor \
            roles/bigquery.jobUser roles/serviceusage.serviceUsageConsumer roles/logging.logWriter; do
  gcloud projects add-iam-policy-binding $PROJECT_ID --member="serviceAccount:$SA" --role="$ROLE" --condition=None
done
# Storage access only on our bucket:
gcloud storage buckets add-iam-policy-binding gs://$BUCKET --member="serviceAccount:$SA" --role=roles/storage.objectAdmin
```

Speech-to-Text and Text-to-Speech need no extra role: an enabled API and the
service-usage role above are enough.

## 4. Static IP, firewall, VM

```bash
gcloud compute addresses create lostpoint-ip --region=$REGION
IP=$(gcloud compute addresses describe lostpoint-ip --region=$REGION --format='value(address)')
echo "Hostname: ${IP//./-}.sslip.io"

gcloud compute firewall-rules create lostpoint-web --network=default --direction=INGRESS \
  --action=ALLOW --rules=tcp:80,tcp:443 --target-tags=lostpoint --source-ranges=0.0.0.0/0

gcloud compute instances create lostpoint-vm --zone=$ZONE --machine-type=e2-micro \
  --image-family=ubuntu-2404-lts-amd64 --image-project=ubuntu-os-cloud \
  --boot-disk-size=30GB --boot-disk-type=pd-standard \
  --address=$IP --tags=lostpoint \
  --service-account=$SA --scopes=cloud-platform
```

SSH (port 22) stays reachable through the default `default-allow-ssh` rule; restrict it to
your IP or IAP if you want.

## 5. First setup and deploy

```bash
gcloud compute scp infra/setup-vm.sh lostpoint-vm:/tmp/ --zone=$ZONE
gcloud compute ssh lostpoint-vm --zone=$ZONE --command "sudo bash /tmp/setup-vm.sh ${IP//./-}.sslip.io"
VM=lostpoint-vm ZONE=$ZONE infra/deploy.sh
```

Then create `/opt/lostpoint/server/.env` on the VM (owned by user `lostpoint`):

```
NODE_ENV=production
PORT=8080
GCP_PROJECT_ID=your-project-id
GCP_REGION=us-central1
GCS_BUCKET=your-project-id-lostpoint
BQ_DATASET=lostpoint
GEMINI_MODEL=gemini-3.8-flash
GEMINI_LOCATION=global
ALERT_THRESHOLD=0.3
```

and restart: `sudo -u lostpoint pm2 reload lostpoint --update-env`.

Also add the hostname `<ip-with-dashes>.sslip.io` to **Firebase console → Authentication →
Settings → Authorized domains**, or Google sign-in will fail.

## 6. Safety (14 December)

```bash
gcloud compute disks snapshot lostpoint-vm --zone=$ZONE --snapshot-names=lostpoint-day4
```

## Read-only checks (safe any time)

```bash
gcloud compute instances describe lostpoint-vm --zone=$ZONE --format='value(status)'
gcloud compute ssh lostpoint-vm --zone=$ZONE --command 'free -m; sudo -u lostpoint pm2 ls'
```
