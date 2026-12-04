# ClipStudio

A website to browse Whop Content Rewards clipping campaigns, understand their rules, and edit videos to match them.

**Live site:** https://mrclipper676-boop.github.io/Divyanshu/ (after GitHub Pages is turned on)

## Features

1. **Campaigns:** All campaigns in one place, with search, filters, sorting (by rate or budget) and favourites.
   - Click a campaign to see all its rules, rate, budget and links.
   - **Explain with AI:** Claude reads the rules and tells you in short what to make and what to avoid, and writes a post caption.
2. **Editor:** Upload a video, then:
   - **⚡ Auto Edit:** Sets the length, 9:16 size and captions to match the campaign's rules. AI mode makes several clips from the video's best moments.
   - **Manual editing:** Trim, speed, crop, zoom, blurred background, text, captions (editable and styled), watermark, music and a progress bar.
   - **Export:** The video is rendered in your browser and never uploaded. You get a warning if the clip breaks a rule.
3. **Tracker:** Where each clip was posted, its views, earnings and status.
4. **Settings:** API keys, AI model choice and backups.

## Where campaigns come from

Whop has no official API for Content Rewards campaigns, so:
- **Apify scraper** (`fayoussef~whop-clipping-campaigns-scraper`): add your Apify token in Settings, then click "Fetch from Whop". It is unofficial, can break at any time, and uses Apify credits.
- **Add manually:** copy-paste the details from Whop.
- **File import:** a JSON/CSV file downloaded from Apify.

## Running it locally

It is a plain static website with no build step.

```bash
python3 -m http.server 8000
# then open http://localhost:8000
```

Opening `index.html` directly from disk does not work, because browsers block the scripts it uses when loaded that way.

## Notes

- All data (campaigns, keys, tracker) is stored only in your browser's localStorage.
- AI features need a Claude API key (paid). The caption model (Whisper) runs in the browser for free and downloads once on first use.
- Chrome or Edge is recommended for exporting. Keep the tab open while exporting.
- Always submit clips on Whop yourself. This is not an official Whop website.
