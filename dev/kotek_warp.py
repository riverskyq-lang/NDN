"""Окрас, нарисованный по-другому (другая поза и толщина), подгоняем под фигуру базовой кошки,
чтобы одежда ложилась так же, как на остальные окрасы.

    python3 dev/kotek_warp.py <исходник.jpg> <выход.png> [имя настройки]

Как работает: по высоте глаза, подбородок, плечи, бёдра и низ лап нового рисунка ставятся на те же места,
что у базовой кошки, а каждая строка тела растягивается или сжимается так, чтобы края тела совпали
с краями базовой кошки. Ниже бёдер (hold) построчно не подгоняем — лапы и хвост у рисунков разные,
и построчная подгонка ломает их контуры: там всё сжимается одинаково, как на уровне бёдер.
Сдвиг в конце сглаживается, чтобы нигде не было изломов. Уши, морда, усы и хвост едут вместе с телом и не обрезаются.
Выход — PNG с прозрачностью на холсте 2048 (как исходники в папке окрасов), его дальше берёт dev/kotek_art.py.
Нужны Pillow, numpy и scipy."""
import sys, os, glob
import numpy as np
from PIL import Image
from scipy import ndimage as ndi
from scipy.interpolate import PchipInterpolator

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
KOTEK = os.path.join(ROOT, 'public/casino/assets/img/kotek')
FRAME = 640                       # слой на сайте
OFF = 52 * FRAME / 920            # где кадр 640 лежит на холсте 1024 (CROP в kotek_art.py)
Z = 2                             # считаем вдвое крупнее, потом уменьшаем

# Настройки под конкретный рисунок: высоты (в кадре 640) базовой кошки → нового рисунка.
# Подбираются по профилям краёв (python3 dev/kotek_warp.py <исходник> - профиль).
PRESETS = {
    # вислоухая: голова ниже, тело шире и ниже, хвост дальше
    'fold': {
        'anchors': [(40, 30), (152, 147), (232, 229), (300, 298), (380, 387), (480, 500), (540, 556), (617, 645), (640, 668)],
        'base_top': 95, 'src_top': 85,       # выше — уши: берём ширину головы на этой высоте
        'base_tail_x': 445, 'src_tail_x': 472,  # правее — хвост, в ширину тела не входит
        'hold': 520,                         # ниже — лапы: растяжение как на уровне бёдер (переход 30 px)
    },
}


def cutout(path, size):
    """Тёмный фон → прозрачность (как cut() в kotek_art.py), но без обрезки краёв."""
    src = Image.open(path).convert('RGB').resize((size, size), Image.LANCZOS)
    rgb = np.asarray(src).astype(np.float32)
    border = np.concatenate([rgb[:8].reshape(-1, 3), rgb[-8:].reshape(-1, 3), rgb[:, :8].reshape(-1, 3), rgb[:, -8:].reshape(-1, 3)])
    bgc = np.median(border, axis=0)
    v = np.abs(rgb - bgc).max(axis=2)
    lab, _ = ndi.label(v < 14)
    edge = np.unique(np.concatenate([lab[0], lab[-1], lab[:, 0], lab[:, -1]]))
    bg = np.isin(lab, edge[edge > 0])
    alpha = np.ones_like(v)
    alpha[bg] = np.clip((v[bg] - 3) / 28.0, 0, 1)
    soft = ndi.gaussian_filter(alpha, 0.6 * Z)
    alpha = np.where(bg, np.maximum(alpha, soft * 0.9), alpha)
    col = rgb.copy()
    m = bg & (alpha > 0.02)
    col[m] = np.clip((rgb[m] - bgc * (1 - alpha[m, None])) / alpha[m, None], 0, 255)
    return col, alpha


def silhouette(alpha, r):
    m = ndi.binary_fill_holes(alpha > 0.5)
    m = ndi.binary_opening(m, structure=ndi.generate_binary_structure(2, 1), iterations=r)   # без усов
    lab, n = ndi.label(m)
    return lab == (np.argmax(ndi.sum(m, lab, range(1, n + 1))) + 1)


def edges(sil, scale, off, tail_x, top):
    """Левый и правый край тела по строкам кадра 640 (хвост и уши не считаются), сглаженные."""
    n = int(np.ceil((sil.shape[0] / scale) - off))
    L, R = np.full(n, np.nan), np.full(n, np.nan)
    for y in range(n):
        yy = int(round((y + off) * scale))
        if yy < 0 or yy >= sil.shape[0]:
            continue
        xs = np.where(sil[yy])[0] / scale - off
        xs = xs[xs < tail_x]
        if len(xs):
            L[y], R[y] = xs.min(), xs.max()
            # хвост прилип к телу: такая строка шире соседних — край берём по соседям
            if xs.max() > tail_x - 4:
                R[y] = np.nan
    for arr in (L, R):
        ok = ~np.isnan(arr)
        idx = np.arange(n)
        arr[:] = np.interp(idx, idx[ok], arr[ok])
        arr[:top] = arr[top]                      # выше макушки — ширина головы
    return ndi.gaussian_filter1d(L, 3), ndi.gaussian_filter1d(R, 3)


def warp(src_path, preset):
    P = PRESETS[preset]
    # исходник (любого размера) считается холстом 1024, как в kotek_art.py; берём его в масштабе «кадр 640 × Z»:
    # пиксель = (координата кадра + OFF) × Z
    col, alpha = cutout(src_path, round(1024 * FRAME / 920 * Z))
    # фигура базовой кошки — по любому готовому окрасу (у всех одна фигура)
    ref = sorted(glob.glob(os.path.join(KOTEK, 'ginger.*.webp')))
    ref = [r for r in ref if '.t.' not in r][0]
    ga = np.asarray(Image.open(ref).convert('RGBA')).astype(np.float32)[..., 3] / 255
    bL, bR = edges(silhouette(ga, 3), 1, 0, P['base_tail_x'], P['base_top'])
    sL, sR = edges(silhouette(alpha, 3 * Z), Z, OFF, P['src_tail_x'], P['src_top'])
    by, sy = zip(*P['anchors'])
    vmap = PchipInterpolator(by, sy, extrapolate=True)
    # для каждого пикселя результата (в Z раз крупнее) — откуда брать в исходнике
    N = FRAME * Z
    rows = np.arange(N) / Z                       # строка результата в кадре 640
    y2r = vmap(rows)                              # откуда она берётся в исходнике
    bi = np.clip(np.round(rows).astype(int), 0, len(bL) - 1)
    si = np.clip(np.round(y2r).astype(int), 0, len(sL) - 1)
    bl, br, sl, sr = bL[bi], bR[bi], sL[si], sR[si]
    hold = P.get('hold')
    if hold:                                      # ниже бёдер — одно и то же растяжение для всех строк
        ref = (rows >= hold - 20) & (rows <= hold)
        t = np.clip((rows - hold) / 30, 0, 1)
        t = t * t * (3 - 2 * t)
        for arr in (bl, br, sl, sr):
            arr[:] = arr * (1 - t) + arr[ref].mean() * t
    ox = (np.arange(N) / Z)[None, :]
    bl, br, sl, sr = (v[:, None] for v in (bl, br, sl, sr))
    k = (sr - sl) / np.maximum(br - bl, 1)
    x2 = np.where(ox < bl, sl - (bl - ox), np.where(ox > br, sr + (ox - br), sl + (ox - bl) * k))
    # сдвиг сглаживаем по строкам и по ширине — без изломов на контурах и по краям тела
    x2 = ox + ndi.gaussian_filter(x2 - ox, (4 * Z, 6 * Z), mode='nearest')
    y2 = np.broadcast_to(y2r[:, None], x2.shape)
    py, px = (y2 + OFF) * Z, (x2 + OFF) * Z
    # премультиплицированные цвета — без тёмной каймы по краям
    pre = np.dstack([col * alpha[..., None], alpha])
    out = np.stack([ndi.map_coordinates(pre[..., c], [py, px], order=1, mode='constant', cval=0) for c in range(4)], axis=-1)
    a = np.clip(out[..., 3], 0, 1)
    rgb = np.where(a[..., None] > 1e-3, out[..., :3] / np.maximum(a[..., None], 1e-3), 0)
    img = Image.fromarray(np.dstack([np.clip(rgb, 0, 255), a * 255]).astype(np.uint8), 'RGBA')
    return img                                    # кадр 640 × Z


def to_canvas(img):
    """Кадр 640×Z → холст 2048, как исходники окрасов (kotek_art.py уменьшит до 1024 и вырежет CROP)."""
    side = round(920 * 2)
    canvas = Image.new('RGBA', (2048, 2048), (0, 0, 0, 0))
    canvas.paste(img.resize((side, side), Image.LANCZOS), (104, 104))
    return canvas


if __name__ == '__main__':
    src, dst = sys.argv[1], sys.argv[2]
    preset = sys.argv[3] if len(sys.argv) > 3 else 'fold'
    to_canvas(warp(src, preset)).save(dst)
    print('ok →', dst)
