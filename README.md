# ClipStudio

Free auto-clipping website for clippers. Upload campaign rules and videos, get vertical clips with captions that follow the rules. Everything runs in your browser, so your videos never leave your device.

**Live site:** https://mrclipper676-boop.github.io/Divyanshu/ (after GitHub Pages is turned on)

## How it works

1. **Rules:** Upload screenshots of the campaign rules. The text is read on your device and the clip settings (length, format, captions, hashtags, no-watermark) are filled in. You can change any setting.
2. **Videos:** Add videos, or a whole folder. Press **Make clips**. Each video is cut into its best parts (by loudness and speech), sized to 9:16 and captioned.
3. **Clips:** Watch, download one by one, or download all as a ZIP. Each clip is checked against your rules.
4. **Editor:** Open any clip (or any video) and edit it yourself: cut, speed, crop, zoom, blurred background, text, captions, watermark, music and progress bar.

## Limits

- YouTube, Twitch, Kick, Instagram and TikTok links cannot be downloaded in a browser. Download the video first, then upload it. Direct `.mp4` links can work.
- Long videos (1 hour+) are slow on phones; use a computer for those. Files over 3 GB are not supported.
- Rendering takes about as long as the clip plays. Keep the tab open.
- Clips are kept only while the page is open. Download them before closing.
- Best parts are chosen by sound (loud, active moments), not by understanding what is said. Check each clip.

## Running it locally

```bash
python3 -m http.server 8000
# then open http://localhost:8000
```
