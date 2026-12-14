# Demo-day checklist (16 December)

## The evening before
- [ ] `git tag demo-final` pushed; the VM runs that commit (`/api/health` ok).
- [ ] Open https://34-31-240-224.sslip.io/api/stats: budget usage well under caps.
- [ ] Do one full rehearsal on the live site: teacher laptop + 3 phones (English, Tamil simple, Hindi), captions on, end class, open all three recaps.
- [ ] Backup video recorded (screen + phone camera) and saved offline on the laptop and a phone.
- [ ] Sample deck `test/sample-lecture.pdf` is on the laptop desktop.
- [ ] Laptop: Chrome signed in to the teacher Google account; mic permission allowed for the site.
- [ ] Phones charged; Chrome on each; site opened once (cached).

## 30 minutes before
- [ ] VM running: `gcloud compute instances describe lostpoint-vm --zone us-central1-a --format='value(status)'` → RUNNING.
- [ ] If the external IP changed: update Caddy LP_HOST and Firebase authorized domains (docs/GUIDE.md §9).
- [ ] Hotspot ready in case the hall Wi-Fi blocks WebSockets.
- [ ] Create the class in advance; QR code on screen; deck uploaded and analysed.
- [ ] Laptop volume up (for the audio recap) and notifications off.

## If something breaks
- Captions fail → say so, show the description and recaps (they don't need the mic).
- Gemini slow → the PDF still shows; continue the demo, descriptions arrive in seconds.
- Network fails → play the backup video and talk over it.
