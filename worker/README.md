# Signup Worker

Takes every signup from goboilthewater.com and puts the person into GoHighLevel.

## Rules it follows
- Creates or finds the contact by email. Adds `src-website` plus tags for role, offer, stage, focus and source (`role-mom`, `lm-chapter-1`, `stage-planning`, `focus-safety`, `from-instagram`, and so on).
- Adds the role tag first, then `auto-welcome-start`, so the Welcome workflow branches correctly.
- Never starts the Welcome again for anyone who already has `auto-welcome-sent`, `auto-welcome-start`, `src-mailchimp-import` or `status-unsubscribed`.
- Honeypot field (`hp`) and, once a Turnstile secret is set, a Turnstile check.
- Only answers requests from goboilthewater.com and www.goboilthewater.com.

## Setup (Cloudflare dashboard, no command line)
1. GHL: Settings > Private Integrations > Create new. Scopes: View Contacts, Edit Contacts. Copy the token (do not paste it in chat).
2. Cloudflare: Workers & Pages > Create > Worker. Name it `gbtw-signup`. Deploy, then Edit code, paste in `index.js`, Deploy.
3. Worker > Settings > Variables and Secrets:
   - Secret `GHL_TOKEN` = the token from step 1
   - Variable `GHL_LOCATION_ID` = `H8slkkGlCGWUBJVUqWwg`
4. Worker > Settings > Domains & Routes > Add > Custom domain > `api.goboilthewater.com` (needs the DNS move to Cloudflare first).
5. Turnstile (optional, recommended): Cloudflare > Turnstile > Add widget for goboilthewater.com, type Invisible. Put the Secret key in the Worker as secret `TURNSTILE_SECRET`, and send the Site key to Claude to paste into `assets/js/gbtw-subscribe.js` (`TURNSTILE_SITEKEY`).

## Check it
`curl -X POST https://api.goboilthewater.com/subscribe -H 'Content-Type: application/json' -H 'Origin: https://goboilthewater.com' -d '{"email":"you+test@gmail.com","role":"Mom","offer":"ch1"}'` should return `{"ok":true,"welcomed":true}` and the contact should appear in GHL with the tags above.
