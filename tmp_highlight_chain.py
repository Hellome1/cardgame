from PIL import Image
import numpy as np

orig = r'C:\Users\ChenZhaoyang\AppData\Local\Temp\chain_spell_orig.png'
dst = r'public/chains/variants/chain_spell.png'

im = Image.open(orig).convert('RGBA')
a = np.array(im).astype(np.float32)
rgb = a[:, :, :3]
alpha = a[:, :, 3]

# 原黑铁底色保持不变，只在其上叠加高光
L = rgb[:, :, 0] * 0.299 + rgb[:, :, 1] * 0.587 + rgb[:, :, 2] * 0.114

# 1) 局部反锐化：强化已有的锻打高光棱线（不改变暗部）
def box_blur(x, r=2):
    k = 2 * r + 1
    acc = np.zeros_like(x)
    for dy in range(-r, r + 1):
        for dx in range(-r, r + 1):
            acc += np.roll(np.roll(x, dy, axis=0), dx, axis=1)
    return acc / (k * k)

blur = box_blur(L, 2)
detail = np.clip((L - blur) * 2.1, 0, None)

# 2) 仅提亮原本较亮的高光面（暗部不动）
x = np.clip(L / 255.0, 0, 1)
t = np.clip((x - 0.30) / (0.95 - 0.30), 0, 1)
spec = (t * t * (3 - 2 * t)) * 105.0

# 3) 链体外缘加一圈细微冷白高光，便于在深色卡面上区分轮廓
solid = alpha > 140
def erode(m, n=1):
    for _ in range(n):
        m = (m & np.roll(m, 1, 0) & np.roll(m, -1, 0)
               & np.roll(m, 1, 1) & np.roll(m, -1, 1))
    return m
rim = solid & ~erode(solid, 2)
rim = rim.astype(np.float32)

add = (detail + spec) * (alpha / 255.0) + rim * 72.0

# 外缘高光偏冷白，暗部保持黑铁原色
warm = add * 0.04
out = np.zeros_like(a)
out[:, :, :3] = np.clip(rgb + add[:, :, None] - np.stack([warm, warm * 0.4, np.zeros_like(warm)], axis=-1), 0, 255)
out[:, :, 3] = alpha

Image.fromarray(out.astype(np.uint8), 'RGBA').save(dst, optimize=True)

op = alpha > 128
print('mean before', rgb[op].mean(axis=0).round(1))
print('mean after ', out[:, :, :3][op].mean(axis=0).round(1))
print('p90 before ', np.percentile(L[op], 90).round(1))
print('p90 after  ', np.percentile((out[:, :, :3][op].mean(axis=1)), 90).round(1))
