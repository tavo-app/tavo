# 小E 形象贴片（首启引导 v2）

- `base.webp` 底图（917×1024）；`m-a / m-h / m-i / m-o` 四种口型贴片（同一位置叠在底图上）；`e-c.webp`、`e-c-r.webp` 左右闭眼贴片（`rig.json` 里两条的 `k` 都是 `e-c`）。
- `rig.json`：底图尺寸 `W/H`、裁切 `crops`（`bust` 半身、`face` 脸，格式 `[x, y, w, h]`，原图坐标）、每块贴片的 `file / x / y / w / h`。
- 来源：规格 demo 内嵌常量，由 `scripts/voice/xiaoe-guide/extract-demo-assets.mjs` 解出。语音与口型表在 `../voices/xiaoe/guide/`。
