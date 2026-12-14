from PIL import Image
import numpy as np

src = r'public/chains/variants/chain_spell.png'
dst = r'public/chains/variants/chain_spell.png'

im = Image.open(src).convert('RGBA')
a = np.array(im).astype(np.float32)
rgb = a[:, :, :3]
alpha = a[:, :, 3]

# 黑铁偏暗：用 gamma 提亮暗部与中间调，同时保留高光层次
x = rgb / 255.0
y = np.power(x, 0.60)
# 轻微提升整体曝光，避免在深色武将牌背景上糊成黑块
y = np.clip(y * 1.06, 0.0, 1.0)

out = np.zeros_like(a)
out[:, :, :3] = y * 255.0
out[:, :, 3] = alpha

res = Image.fromarray(out.astype(np.uint8), 'RGBA')
res.save(dst, optimize=True)

opaque = alpha > 128
print('mean before', rgb[opaque].mean(axis=0).round(1))
print('mean after ', out[:, :, :3][opaque].mean(axis=0).round(1))
print('lum p10/p50/p90 after',
      np.percentile(out[:, :, :3][opaque].mean(axis=1), [10, 50, 90]).round(1))
