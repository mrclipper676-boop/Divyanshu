# Divyanshu's Block Adventure

A 30-second blocky (voxel-style) animated short. It's an original character and world, with procedural textures and no game assets.

**Watch:** `divyanshu_block_adventure.mp4`

Story: sunrise over the island → Divyanshu walks out of his house and waves → chops a tree → builds a pillar → night falls and he lights a torch.

## Re-render
```bash
npm install
node video/render.mjs video/frames 30          # 900 frames, 1920x1080, three.js in headless Chromium
python3 video/audio.py sound.wav               # chiptune music + sound effects
ffmpeg -framerate 30 -i video/frames/f_%05d.jpg -i sound.wav \
  -c:v libx264 -pix_fmt yuv420p -crf 18 -c:a aac -b:a 192k -shortest divyanshu_block_adventure.mp4
```
Edit `video/scene.js` to change the story (`heroState`), camera (`cameraAt`) or sky.
