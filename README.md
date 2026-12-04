# ClipStudio

Whop Content Rewards ke clipping campaigns dekhne, unke rules samajhne, aur rules ke hisaab se video edit karne ki website.

## Kya kya hai

1. **Campaigns:** Saare campaigns ek jagah. Search, filter, sort (rate, budget) aur favourite.
   - Campaign par click karo: saare rules, rate, budget aur links dikhenge.
   - **AI se samjho:** Claude rules padh ke short mein batata hai kya banana hai, kya nahi, aur post caption likh deta hai.
2. **Editor:** Video upload karo, fir:
   - **⚡ Auto Edit:** Campaign ke rules ke hisaab se length, 9:16 size aur captions apne aap. AI mode mein video ke best moments se kai clips bana deta hai.
   - **Khud edit:** Cut, speed, crop, zoom, blur background, text, captions (edit + style), watermark, music, progress bar.
   - **Export:** Video aapke browser mein hi banta hai, kahin upload nahi hota. Rules todne par warning dikhti hai.
3. **Tracker:** Kaunsi clip kahan post ki, views, kamai aur status.
4. **Settings:** API keys, model, backup.

## Campaigns kahan se aate hain

Whop ka official API Content Rewards campaigns nahi deta. Isliye:
- **Apify scraper** (`fayoussef~whop-clipping-campaigns-scraper`): Settings mein Apify token daalo, fir "Whop se naye laao". Ye unofficial hai, kabhi bhi toot sakta hai, aur Apify credits lagte hain.
- **Khud add karo:** Whop se details copy-paste karo.
- **File import:** Apify se download ki JSON/CSV.

## Chalana

Ye simple static website hai, koi build nahi chahiye.

```bash
python3 -m http.server 8000
# fir browser mein http://localhost:8000 kholo
```

GitHub Pages par bhi free chal sakti hai (repo Settings → Pages → branch chuno → root).

## Zaroori baatein

- Saara data (campaigns, keys, tracker) sirf aapke browser ke localStorage mein rehta hai.
- AI ke liye Claude API key chahiye (paid). Captions ka AI (Whisper) browser mein free chalta hai, pehli baar model download hota hai.
- Export ke liye Chrome ya Edge best hai. Export ke time tab khula rakho.
- Clips Whop par hamesha khud submit karo. Ye website Whop ki official website nahi hai.
