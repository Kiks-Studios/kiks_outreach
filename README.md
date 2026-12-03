# Kiks Outreach — Team Setup & Usage Guide

Autonomous AI lead discovery, qualification, and outreach engine built for **Kiks Studios** (`www.kiksstudios.com`).

It continuously finds early-stage brands and businesses that need **custom websites (Figma + Next.js/Framer), photo/video shoots & monthly reels, 2-week brand & packaging sprints, and SEO/GEO**, writes natural human-sounding outreach, sends across **Email (25/day cap)** and **WhatsApp (unlimited)**, and automatically fires **3-day follow-ups** if they don't reply.

---

## 1. What You Need Before Starting

| Requirement | Details |
| :--- | :--- |
| **Node.js v24+** | Required for built-in `node:sqlite`. Check with `node -v` (install from [nodejs.org](https://nodejs.org)). |
| **Gemini API Key** | Free or paid key from [aistudio.google.com/apikey](https://aistudio.google.com/apikey) (uses `gemini-3.5-flash-lite`). |
| **WhatsApp Account** | Any WhatsApp / WhatsApp Business number on your phone (linked via QR once, just like WhatsApp Web). |
| **Email Sender** | **Resend API key** (recommended, using your verified `@kiksstudios.com` email) or Gmail/Workspace SMTP. |
| **Serper API Key** *(Optional)* | Optional Google search key from [serper.dev](https://serper.dev) for faster discovery. Works out-of-the-box without it via DuckDuckGo. |

---

## 2. 5-Minute Installation

Open a terminal (PowerShell / Command Prompt / Mac Terminal) and run:

```bash
git clone https://github.com/bhumith/kiks_outreach.git
cd kiks_outreach
npm install
npm run build
npm start
```

Open your browser and go to:

> **http://localhost:4010/**

---

## 3. One-Time Dashboard Setup

### Step A — Configure Your Identity & AI (`Settings` tab)
1. Open **Settings** in the left sidebar.
2. Under **Gemini AI & Search**:
   - Paste your **Gemini API Key**.
   - Keep **Gemini Model** set to `gemini-3.5-flash-lite`.
3. Under **Email Sending (Resend / SMTP)**:
   - Select **Resend API (Recommended)** and paste your **Resend API Key**.
   - Set **From Email** and **Reply-To Email** to **your own** studio address (e.g., `shivansh@kiksstudios.com` or `yourname@kiksstudios.com`).
   - Set **Sender Name** to your name (e.g., `Shivansh Pandey`).
   - Keep **Daily Email Limit** at **`25`** (protects `kiksstudios.com` from spam filters).
   - Keep **Daily WhatsApp Limit** at **`0`** (`0` = unlimited).
4. Click **Save Settings**, then click **Test Connection** to verify email.

### Step B — Link WhatsApp (`Autopilot` tab)
1. Go to the **Autopilot** tab.
2. Under **Direct WhatsApp Automation**, click **Link WhatsApp**.
3. Open WhatsApp on your phone → **Settings / Menu → Linked Devices → Link a Device** → scan the QR code.
4. Once it shows **Connected**, your session is saved locally in `wa_auth/` — you won't need to scan again unless you log out.

---

## 4. How to Use Kiks Outreach

### Mode 1: Full Zero-Touch Autopilot (Recommended)
Once WhatsApp is linked (and/or Resend is verified), Autopilot runs on its own:

1. Open the **Autopilot** tab.
2. Pick your **Target Niche** and **City** (e.g., `new clothing brand` + `Bengaluru`, `boutique cafe` + `Mumbai`, `interior design studio` + `Hyderabad`).
3. Leave **Continuous Hunter Mode** checked (`ON`) so it automatically rotates queries and niches round after round.
4. Keep **Min ICP Fit Score** at **`60`** (automatically skips news sites, magazines, blogs, directories, and competing agencies).
5. Keep **Delay between sends** at **`30`–`45` seconds** for safe, human-paced sending.
6. Click **Start Autonomous Outreach** (or leave it — it automatically resumes on restart unless you click **Stop Autopilot**).

**What happens automatically:**
- Hunts fresh brand websites → crawls homepage + contact/about/policy pages for emails, phone numbers, socials, and real website/media/SEO gaps.
- Scores every lead `0–100` with Gemini AI and skips non-clients (`< 60`).
- Writes a natural, human-sounding cold email, WhatsApp text, and 3-day follow-ups focused on Kiks Studios' core services.
- Sends **WhatsApp DMs with no daily cap** and **Emails strictly capped at 25/day**.
- Checks every **15 minutes** for leads contacted **3+ days ago** with no reply and sends their **3-day follow-ups automatically**.
- **Reply Guard:** If a lead replies on WhatsApp, their 3-day follow-up automatically pauses.

---

### Mode 2: Manual / Targeted Outreach (`Discover` + `Review Queue`)
Use this when you already have specific brands or high-ticket prospects you want to review by hand before sending:

1. Go to **Discover**:
   - Search by **Niche + City** to pull fresh leads, **or**
   - Paste specific website URLs into **Bulk Import URLs** (one per line).
2. Click **Analyze All Pending** to scrape contact info and generate AI drafts.
3. Go to **Review Queue**:
   - Click any lead on the left to inspect their **Fit Score**, **USP**, and **Site Audit Findings**.
   - Switch tabs between **Cold Email**, **3-Day Follow-Up**, and **WhatsApp DM** (which also lets you edit the 3-day WhatsApp follow-up).
   - Tweak the copy if you want, or click **Regenerate** (`Short`, `Visual / Shoot`, or `Site Audit`) to try another angle.
   - Click **Send Email Now** or **Send WhatsApp Directly**.

---

### Mode 3: Always-On Background Mode on Windows (Survives Reboots)
If you want Kiks Outreach running silently in the background every time you turn on your Windows laptop (no terminal window needed):

- **Turn ON Windows Auto-Start:** Double-click `enable-windows-autostart.bat` inside the project folder.
- **Turn OFF Windows Auto-Start:** Double-click `disable-windows-autostart.bat`.
- **Pause Outreach Anytime:** Open **http://localhost:4010/** → **Autopilot** → click **Stop Autopilot**.

---

## 5. Team Coordination & Safety Rules (Important!)

Because each team member runs Kiks Outreach on their own machine with a local SQLite database (`kiks_outreach.db`), follow these 4 rules so we don't overlap or hurt deliverability:

1. **Split Cities & Niches Across the Team**
   Agree on who targets which city/category so two teammates don't message the same founder:
   - *Example:* Person A → Bengaluru (D2C fashion, streetwear, skincare)
   - *Example:* Person B → Mumbai (cafes, jewelry, boutique studios, events)
   - *Example:* Person C → Hyderabad / Delhi NCR (interior studios, fitness, startups)
2. **Never Raise the Email Cap Above 25/Day per Mailbox**
   Sending >25 cold emails/day from one `@kiksstudios.com` address risks landing the entire studio domain in spam. Keep **Daily Email Limit = 25**.
3. **Keep WhatsApp Delays Realistic (`30–60s`)**
   WhatsApp has no hard daily cap in the app, so keep the send delay at `30s+` and ideally run it on a business/studio WhatsApp number rather than a brand-new SIM.
4. **Never Share or Commit Your Local Files**
   Your API keys, leads database (`kiks_outreach.db`), logs (`kiks_outreach.log`), and WhatsApp session (`wa_auth/`) are strictly local and already excluded in `.gitignore`. Never send `wa_auth/` or `kiks_outreach.db` to anyone else.

---

## 6. Quick Troubleshooting

| Issue | Fix |
| :--- | :--- |
| **Browser can't open `localhost:4010`** | Run `npm start` in the project folder (or check `kiks_outreach.log` if using Windows auto-start). |
| **Email fails with "domain not verified"** | Make sure `kiksstudios.com` DNS records are verified in Resend and your `From Email` ends in `@kiksstudios.com`. Autopilot will automatically pause emails for 10 min and retry while continuing WhatsApp. |
| **WhatsApp shows Disconnected** | Go to **Autopilot → Link WhatsApp** and re-scan the QR code from your phone. |
| **Gemini API 404 error** | Open **Settings** and make sure **Gemini Model** is set to `gemini-3.5-flash-lite`. |
| **Want to stop everything immediately** | Open **http://localhost:4010/** → **Autopilot → Stop Autopilot**, and close the terminal (or run `disable-windows-autostart.bat`). |
