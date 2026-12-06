"""Картинки котэка: исходники (белая/цветная графика на тёмном фоне, холст как у кошки) → слои для сайта.

    python3 dev/kotek_art.py "/путь/к/папке/хината"

Папка: окрасы/, голова/, одежда/, аксессуары/ — имя файла = название вещи (см. FILES ниже).
Результат: public/casino/assets/img/kotek/<id>.<hash>.webp (слой 640×640 с прозрачностью),
           public/casino/assets/img/kotek/<id>.t.<hash>.webp (миниатюра 128×128, вещь крупно),
           public/casino/assets/img/kotek/<id>.m.<hash>.webp (тот же слой 256×256 — для маленьких котиков, напр. в рейтинге),
           public/casino/assets/js/kotek-art.js — какие картинки есть (kotek.js показывает только их).
Все слои — один и тот же квадрат холста, поэтому просто накладываются друг на друга.
Нужны Pillow и scipy."""
import sys, os, json, hashlib, glob
import numpy as np
from PIL import Image
from scipy import ndimage as ndi

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
OUT_DIR = os.path.join(ROOT, 'public/casino/assets/img/kotek')
MANIFEST = os.path.join(ROOT, 'public/casino/assets/js/kotek-art.js')
CROP = (52, 52, 972, 972)    # квадрат строго вокруг центра холста 1024: кошка стоит так же, как на исходниках (не центруем по хвосту)
SIZE, THUMB, MID = 640, 128, 256

# файл (без расширения) → id вещи в kotek.js
FILES = {
    'окрасы/рыжая': 'ginger', 'окрасы/серая': 'tabby', 'окрасы/черная пантера': 'panther', 'окрасы/сиамская': 'siam',
    'окрасы/трёхцветная': 'calico', 'окрасы/белый сфинкс': 'sphynx', 'окрасы/гламурная': 'glam', 'окрасы/золотая': 'gold',
    'окрасы/космическая': 'cosmo', 'окрасы/пергаментная': 'parchment', 'окрасы/звёздная': 'stargaze', 'окрасы/неоновая': 'neon',
    # нарисована в другой позе — PNG уже подогнан под фигуру базовой кошки: dev/kotek_warp.py <jpg> <png> fold
    'окрасы/вислоухая': 'fold',
}
# головные уборы и аксессуары пока убраны с сайта — когда вернём, перенести эти строки в FILES
LATER = {
    'голова/шапка с ушами': 'bow', 'голова/шапка ндн': 'cap', 'голова/Панамка': 'panama', 'голова/Наушники': 'phones',
    'голова/Беретик': 'beret', 'голова/Ковбойская шляпа': 'cowboy', 'голова/Корона Жанны': 'crown', 'голова/Нимб олда': 'halo',
    'голова/Шапка Стрыкало': 'strykhat', 'голова/Корона из звёзд': 'starcrown',
    'аксессуары/Колокольчик': 'bell', 'аксессуары/Серые вансы': 'vans', 'аксессуары/Синяя гитара': 'guitar',
    'аксессуары/Зелёные записки': 'notes', 'аксессуары/Медиатор': 'pick', 'аксессуары/Очки-сердечки': 'hearts',
    'аксессуары/Петличка': 'mic', 'аксессуары/Счастливая монетка': 'coin', 'аксессуары/Алмазный ошейник': 'collar',
    'аксессуары/Значок тру фана': 'badge', 'аксессуары/Гитара Жанны': 'zhguitar', 'аксессуары/Звёздный ошейник': 'starcollar',
}
FILES.update({
    'одежда/оранжевый шарф': 'scarf', 'одежда/thrasher': 'hoodie', 'одежда/кофта в полоску': 'stripes',
    'одежда/гламурная шуба': 'leather',
    # готовые PNG с прозрачностью (папка одежда/png)
    'одежда/png/вязанная кофта': 'denim', 'одежда/png/костюм крупье': 'dealer', 'одежда/png/смокинг': 'tux',
    'одежда/png/худи ндн': 'nenew', 'одежда/png/красный мерч': 'redmerch',
    'одежда/png/новые/Футболка Off-White': 'offwhite', 'одежда/png/новые/Худи Stussy': 'stussy', 'одежда/png/новые/Джокер': 'joker',
    'одежда/png/новые/KILLA': 'killa', 'одежда/png/новые/Худи Пивозавр': 'pivo',
    'одежда/png/новые/Лавовая (окрас)': 'lava', 'одежда/png/новые/Мерч x КАКАЯ РАЗНИЦА': 'kakmerch', 'одежда/png/мерч жанульки': 'zhmerch', 'одежда/png/старый мерч': 'oldmerch',
})
# вещи со светлым контуром и тёмными деталями внутри (линии вязки, чёрная ткань): всё внутри контура остаётся непрозрачным
SOLID = {'offwhite'}
# на исходнике вокруг вещи нарисован тонкий контур кошки: оставляем только саму вещь (самое большое пятно)
BLOB = set()
# худи на том же шаблоне, что Thrasher: форму (прозрачность) берём у него, цвет — свой
MASK = {'stussy': 'hoodie', 'pivo': 'hoodie'}


def only_blob(img):
    """Убирает тонкие линии вокруг вещи: остаётся самое большое сплошное пятно (с дырками внутри — заливаем)."""
    a = np.asarray(img)[:, :, 3].astype(np.float32) / 255
    core = ndi.binary_opening(a > 0.35, structure=np.ones((3, 3)), iterations=3)
    lab, n = ndi.label(core)
    if not n:
        return img
    sizes = ndi.sum(core, lab, range(1, n + 1))
    keep = ndi.binary_fill_holes(lab == (np.argmax(sizes) + 1))
    keep = ndi.binary_dilation(keep, iterations=4)
    soft = np.clip(ndi.gaussian_filter(keep.astype(np.float32), 1.2) * 1.4, 0, 1)
    arr = np.asarray(img).copy()
    arr[:, :, 3] = (a * soft * 255).astype(np.uint8)
    return Image.fromarray(arr, 'RGBA')


def cut(path, overlay, solid=False, T=14):
    """Тёмный фон (цвет краёв холста), связанный с краем, становится прозрачным; свечение на фоне сохраняется."""
    src = Image.open(path)
    if src.mode in ('RGBA', 'LA') or 'transparency' in src.info:  # уже без фона — берём как есть
        return src.convert('RGBA').resize((1024, 1024), Image.LANCZOS).crop(CROP).resize((SIZE, SIZE), Image.LANCZOS)
    im = src.convert('RGB').resize((1024, 1024), Image.LANCZOS).crop(CROP)
    rgb = np.asarray(im).astype(np.float32)
    border = np.concatenate([rgb[:8].reshape(-1, 3), rgb[-8:].reshape(-1, 3), rgb[:, :8].reshape(-1, 3), rgb[:, -8:].reshape(-1, 3)])
    bgc = np.median(border, axis=0)
    v = np.abs(rgb - bgc).max(axis=2)
    lab, _ = ndi.label(v < T)
    edge = np.unique(np.concatenate([lab[0], lab[-1], lab[:, 0], lab[:, -1]]))
    bg = np.isin(lab, edge[edge > 0])
    if overlay:  # закрытые чёрные пустоты внутри вещи
        holes, m = ndi.label(v < 5)
        if m:
            sizes = ndi.sum(np.ones_like(v), holes, range(1, m + 1))
            bg |= np.isin(holes, np.where(sizes > 250)[0] + 1)
    if solid:  # заклеиваем узкие щели контура (через них фон протекал в чёрные детали), внутри прозрачен лишь вырез горловины
        fg = v >= T
        closed = ndi.binary_closing(np.pad(fg, 30), structure=ndi.generate_binary_structure(2, 1), iterations=10)[30:-30, 30:-30]
        shape = ndi.binary_fill_holes(closed)
        ys = np.where(shape.any(axis=1))[0]
        top = ys.min() + (ys.max() - ys.min()) * 0.15
        dark, k = ndi.label(shape & ~fg)
        for i in range(1, k + 1):
            if np.where(dark == i)[0].mean() < top:
                shape[dark == i] = False
        bg &= ~shape
    alpha = np.ones_like(v)
    alpha[bg] = np.clip((v[bg] - 3) / 28.0, 0, 1)
    soft = ndi.gaussian_filter(alpha, 0.6)
    alpha = np.where(bg, np.maximum(alpha, soft * 0.9), alpha)
    col = rgb.copy()
    m = bg & (alpha > 0.02)
    col[m] = np.clip((rgb[m] - bgc * (1 - alpha[m, None])) / alpha[m, None], 0, 255)
    return Image.fromarray(np.dstack([col, alpha * 255]).astype(np.uint8), 'RGBA').resize((SIZE, SIZE), Image.LANCZOS)


def thumb(img, whole=False):
    if whole:  # окрасы: вся кошка в кадре как есть, без центрирования по хвосту
        return img.resize((THUMB, THUMB), Image.LANCZOS)
    a = np.asarray(img)[:, :, 3]
    ys, xs = np.where(a > 40)
    x0, x1, y0, y1 = xs.min(), xs.max(), ys.min(), ys.max()
    side = int(max(x1 - x0, y1 - y0) * 1.08) + 2
    cx, cy = (x0 + x1) // 2, (y0 + y1) // 2
    box = (cx - side // 2, cy - side // 2, cx - side // 2 + side, cy - side // 2 + side)
    return img.crop(box).resize((THUMB, THUMB), Image.LANCZOS)


def save(img, name):
    tmp = os.path.join(OUT_DIR, name + '.tmp.webp')
    img.save(tmp, 'WEBP', quality=86, method=6)
    h = hashlib.sha1(open(tmp, 'rb').read()).hexdigest()[:8]
    final = f'{name}.{h}.webp'
    os.replace(tmp, os.path.join(OUT_DIR, final))
    return final


def main(src):
    os.makedirs(OUT_DIR, exist_ok=True)
    old = set(os.listdir(OUT_DIR))
    art, used = {}, set()
    for stem, id_ in FILES.items():
        hit = [p for p in glob.glob(os.path.join(src, stem + '.*')) if p.lower().endswith(('.png', '.jpg', '.jpeg', '.webp'))]
        if not hit:
            continue
        # окрас — из папки «окрасы» или с пометкой «(окрас)» в имени файла: вся кошка, миниатюра без центрирования
        skin = stem.startswith('окрасы') or '(окрас)' in stem
        layer = cut(hit[0], overlay=not skin, solid=id_ in SOLID)
        if id_ in BLOB:
            layer = only_blob(layer)
        if id_ in MASK:
            src_ = [p for p in glob.glob(os.path.join(src, [k for k, v in FILES.items() if v == MASK[id_]][0] + '.*'))][0]
            arr = np.asarray(only_blob(cut(src_, overlay=True))).copy()   # без слабого свечения вокруг
            arr[:, :, :3] = np.asarray(cut(hit[0], overlay=True, solid=True))[:, :, :3]
            layer = Image.fromarray(arr, 'RGBA')
        f, t, m = save(layer, id_), save(thumb(layer, whole=skin), id_ + '.t'), save(layer.resize((MID, MID), Image.LANCZOS), id_ + '.m')
        art[id_] = [f, t, m]
        used |= {f, t, m}
        print('ok', id_, '←', os.path.relpath(hit[0], src))
    # базовая кошка (без окраса) — белая маска из исходного рисунка в том же квадрате
    base = os.path.join(ROOT, 'dev/kotek-base-src.jpg')
    if os.path.exists(base):
        L = np.asarray(Image.open(base).convert('L').resize((1024, 1024), Image.LANCZOS).crop(CROP)).astype(np.float32)
        a = np.clip((L - 40) / 160, 0, 1)
        img = Image.fromarray(np.dstack([np.full_like(L, 255)] * 3 + [a * 255]).astype(np.uint8), 'RGBA').resize((SIZE, SIZE), Image.LANCZOS)
        f, m = save(img, 'base'), save(img.resize((MID, MID), Image.LANCZOS), 'base.m')
        art['_base'] = [f, f, m]
        used |= {f, m}
    else:                           # исходника нет (его нет в репозитории) — оставляем готовую базовую кошку
        prev = sorted(x for x in old if x.startswith('base.') and not x.startswith('base.m.') and x.endswith('.webp'))
        if prev:
            f = prev[-1]
            m = save(Image.open(os.path.join(OUT_DIR, f)).convert('RGBA').resize((MID, MID), Image.LANCZOS), 'base.m')
            art['_base'] = [f, f, m]
            used |= {f, m}
    for x in old - used:            # старые версии картинок убираем
        if x.endswith('.webp'):
            os.remove(os.path.join(OUT_DIR, x))
    with open(MANIFEST, 'w', encoding='utf-8') as fh:
        fh.write('/* Создаётся dev/kotek_art.py — вручную не править. id вещи → [слой 640×640, миниатюра, слой 256×256]. */\n')
        fh.write('self.NDN_KOTEK_ART = ' + json.dumps(art, ensure_ascii=False, sort_keys=True) + ';\n')
    print(len(art), 'картинок →', os.path.relpath(MANIFEST, ROOT))


if __name__ == '__main__':
    main(sys.argv[1])
