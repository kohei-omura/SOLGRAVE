"""VRM を、ゲーム内の見た目を変えずに小さくする。
 ・1024 四方を超える絵を 1024 に縮める（ゲームは読み込み後に 1024 へ縮めて使うため、表示は同じ）
 ・表情の変形データは、ほとんどがゼロなので「動く点だけ」（sparse）で持つ
 ・サムネイルは 128 四方にする（ゲームでは使わない）
使い方: python3 tools/slim_vrm.py 入力.vrm 出力.vrm    （Pillow と numpy が要る）"""
import io, json, struct, sys
import numpy as np
from PIL import Image
src, dst = sys.argv[1:3]
b = open(src, 'rb').read()
n = struct.unpack('<I', b[12:16])[0]
j = json.loads(b[20:20 + n]); body = b[20 + n + 8:]
bv, acc = j['bufferViews'], j['accessors']
raw = lambda i: body[bv[i].get('byteOffset', 0):bv[i].get('byteOffset', 0) + bv[i]['byteLength']]
chunks = {i: raw(i) for i in range(len(bv))}
thumb = (j['extensions'].get('VRMC_vrm') or {}).get('meta', {}).get('thumbnailImage')
for i, im in enumerate(j['images']):
    v = im['bufferView']; p = Image.open(io.BytesIO(chunks[v])); cap = 128 if i == thumb or im.get('name') == 'Thumbnail' else 1024
    if max(p.size) <= cap: continue
    k = cap / max(p.size); p = p.resize((round(p.width * k), round(p.height * k)), Image.LANCZOS)
    o = io.BytesIO(); p.save(o, 'PNG', optimize=True)
    if len(o.getvalue()) < len(chunks[v]): chunks[v] = o.getvalue(); im['mimeType'] = 'image/png'
morph = {a for m in j['meshes'] for p in m['primitives'] for t in p.get('targets', []) for a in t.values()}
other = {a for m in j['meshes'] for p in m['primitives'] for a in [*p['attributes'].values(), p.get('indices')]}
used = {}
for k, a in enumerate(acc):
    if 'bufferView' in a: used.setdefault(a['bufferView'], []).append(k)
for a in sorted(morph - other):
    A = acc[a]
    if 'sparse' in A or 'bufferView' not in A or A['componentType'] != 5126 or A['type'] != 'VEC3': continue
    v = A['bufferView']
    if used[v] != [a] or bv[v].get('byteStride', 12) != 12: continue
    x = np.frombuffer(chunks[v], '<f4', A['count'] * 3, A.get('byteOffset', 0)).reshape(-1, 3)
    idx = np.flatnonzero(np.abs(x).max(1) > 0)
    if len(idx) * 16 + 32 >= len(chunks[v]): continue
    if not len(idx): idx = np.array([0])
    del A['bufferView']; A.pop('byteOffset', None)
    chunks[v] = idx.astype('<u4').tobytes(); bv[v] = {'buffer': 0}
    bv.append({'buffer': 0}); w = len(bv) - 1; chunks[w] = x[idx].astype('<f4').tobytes()
    A['sparse'] = {'count': int(len(idx)), 'indices': {'bufferView': v, 'componentType': 5125}, 'values': {'bufferView': w}}
out = bytearray()
for i in range(len(bv)):
    out += b'\0' * (-len(out) % 4); bv[i]['byteOffset'] = len(out); bv[i]['byteLength'] = len(chunks[i]); out += chunks[i]
out += b'\0' * (-len(out) % 4); j['buffers'] = [{'byteLength': len(out)}]
js = json.dumps(j, ensure_ascii=False, separators=(',', ':')).encode(); js += b' ' * (-len(js) % 4)
open(dst, 'wb').write(struct.pack('<4sII', b'glTF', 2, 28 + len(js) + len(out)) + struct.pack('<I4s', len(js), b'JSON') + js + struct.pack('<I4s', len(out), b'BIN\0') + bytes(out))
print(src, len(b) // 1024, 'KB →', (28 + len(js) + len(out)) // 1024, 'KB')
