# Kiks Outreach — AI Lead Discovery & Personalized Mailer

Full-stack outbound lead engine built for **KiksStudios LLP** (`www.kiksstudios.com`).

## Features
- **Lead Discovery**: Finds real brand websites by niche + city (Serper Google API or zero-key DuckDuckGo fallback), automatically filtering out marketplaces and directories, plus bulk URL import.
- **Deep Site & Email Hunter**: Crawls `/`, `/contact`, `/about`, and Shopify/D2C `/policies/*` pages in parallel to extract business emails, decode Cloudflare `data-cfemail`, pull socials, detect pre-launch waitlists, and surface concrete technical/UX audit findings (missing OpenGraph preview cards, missing WhatsApp capture, SEO gaps).
- **Gemini AI Pitch Engine**: Generates tailored business USP summaries, pitch angles, properly capitalized 120–160 word cold emails (`Magnetic Pitch`, `Visual / Shoot`, `Site Audit + AI`), and 3-day follow-ups.
- **Review Queue & Direct Sending**: Supports both **Resend API** and **Gmail / Google Workspace SMTP**, with daily send limits, duplicate-recipient protection, send audit logs, and an **Open in Gmail** fallback.
- **Zero-Native-Build SQLite Storage**: Uses Node 24's built-in `node:sqlite` (`kiks_outreach.db` is gitignored so API keys and leads stay strictly local).

## Quick Start
```bash
npm install
npm run build
npm start
```
Then open **http://localhost:4010/** and configure your Gemini API key and Resend/SMTP settings inside the **Settings** tab.
