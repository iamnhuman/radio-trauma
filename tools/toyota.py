"""Two casts and swept free strands, registered to the supplied Toyota plate."""
import json
import struct

import cv2 as cv
import numpy as np

from prepare import shape_fields, smooth, surface_maps
from shapes import ROOT, WORK, SIZE, blank, blur, clean, tube

# Centre, first free cross-section, lower pole, starting radius, waist, bead.
# Measurements are in the 1920 px source. The webbing that spans two parts
# stays in the main solid. Only a strand with a free end can shed a drop.
EMBLEM = [
    (732, 363, 406, 6, 3.0, 5.4), (1197, 367, 442, 7, 3.1, 7.5),
    (457, 646, 720, 5, 1.9, 5.5), (600, 671, 813, 12, 3.4, 9.3),
    (665, 697, 751, 9, 2.8, 5.8), (996, 728, 792, 8, 2.5, 6.0),
    (1300, 687, 846, 12, 3.7, 9.6), (1480, 642, 709, 5, 1.9, 5.7),
    (1627, 897, 969, 7, 2.5, 6.0), (373, 977, 1061, 8, 2.9, 9.0),
    (506, 1085, 1223, 12, 3.8, 10.1), (797, 1193, 1214, 6, 3.3, 3.4),
    (855, 1191, 1249, 8, 2.5, 6.0), (1298, 1147, 1234, 9, 4.2, 9.5),
    (1544, 1005, 1105, 5, 3.4, 9.1),
]
WORD = [
    (235, 1286, 1436, 7, 2.9, 7.3), (399, 1700, 1794, 7, 2.8, 8.1),
    (570, 1596, 1708, 8, 2.7, 8.4), (606, 1400, 1453, 5, 2.2, 5.0),
    (812, 1624, 1669, 4, 1.6, 3.3), (858, 1694, 1810, 7, 3.1, 8.6),
    (903, 1466, 1523, 4, 2.1, 5.3), (1017, 1599, 1672, 8, 2.4, 7.2),
    (1049, 1402, 1438, 5, 2.2, 4.4), (1093, 1399, 1479, 4, 1.7, 4.9),
    (1137, 1595, 1644, 5, 2.1, 2.7), (1285, 1652, 1738, 6, 2.8, 6.1),
    (1427, 1609, 1669, 8, 3.0, 6.4), (1486, 1755, 1843, 9, 3.5, 7.9),
    (1623, 1682, 1765, 6, 2.6, 7.0), (1638, 1271, 1354, 6, 2.2, 4.8),
]


def separate(mask, measures):
    scale = SIZE/1920
    def atlas(q):
        return round((q+.5)*scale-.5)
    paths = []
    for x, cut, tip, root, waist, bulb in measures:
        radius = int(np.ceil(max(root, bulb)))+3
        mask[cut:tip+3, x-radius:x+radius+1] = 0
        end = tip-bulb
        h = end-cut
        path = [(cut-root, root*1.16), (cut, root),
                (cut+h*.24, waist+.30*(root-waist)), (cut+h*.54, waist),
                (end-min(1.42*bulb,h*.25), waist*.46+bulb*.54),
                (end, bulb), (tip, 0)]
        paths.append([(atlas(x), atlas(y), round(r*scale, 2)) for y,r in path])
    field = cv.resize(mask,(SIZE,SIZE),interpolation=cv.INTER_NEAREST_EXACT)
    return clean(field, 75, 45), paths


def main():
    # Keep the measured silhouette and material fields independent of
    # fine grain in the 2048 px colour plate. Both share the same UVs.
    rgb = cv.imread(str(ROOT/'assets/toyota/sculpt.png'))[:,:,::-1]
    assert rgb.shape == (1920,1920,3)
    brightness = rgb.max(axis=2)
    solid = (brightness > 21).astype('uint8')
    # Keep the soft red light above the crown out of the physical silhouette.
    # A higher threshold elsewhere would break the dark steel and webbing.
    crown = np.s_[145:239,805:1060]
    solid[crown] = brightness[crown] > 47
    _, labels, stats, _ = cv.connectedComponentsWithStats(solid, connectivity=4)
    parts = np.argsort(-stats[1:,4])[:2]+1
    assert stats[parts[0],1] < 200 and stats[parts[1],1] > 1000
    masks, sweeps = {}, {}
    threads = blank()
    for name, part, rows in zip(('Emblem','TOYOTA'),parts,(EMBLEM,WORD)):
        mask = (labels==part).astype('uint8')
        # Two deep red bands are darker than the threshold at their roots.
        if name=='Emblem':
            cv.ellipse(mask,(600,654),(10,21),0,0,360,1,-1)
            cv.ellipse(mask,(506,1068),(10,19),0,0,360,1,-1)
        masks[name], sweeps[name] = separate(mask,rows)
        for path in sweeps[name]:
            threads |= tube(path)
    occupied = np.maximum.reduce([threads,*masks.values()])
    grid = cv.resize(rgb,(SIZE,SIZE),interpolation=cv.INTER_LINEAR)
    # Warm specular highlights on fat are much paler than on RadioTrauma.
    # Reject them from the metal mask using the surrounding colour.
    r,g,b = grid.astype('f').transpose(2,0,1)
    tissue = smooth((blur((r-.5*(g+b))/(r+20),4.5)-.105)/.08)
    height, metal = surface_maps(grid,tissue,threads,occupied)
    colour = cv.imread(str(ROOT/'assets/toyota/plate.png'))[:,:,::-1]
    assert colour.shape == (SIZE,SIZE,3)
    colour.tofile(WORK/'plate.rgb')
    cv.imread(str(WORK/'finish.png'))[:,:,::-1].tofile(WORK/'finish.rgb')
    records, tips = [], []
    with open(WORK/'fields.bin','wb') as out:
        for i,(name,mask) in enumerate(masks.items()):
            l,t,w,h = cv.boundingRect(mask)
            rect = l-9,t-9,w+18,h+18
            layers = shape_fields(name,mask,rect,metal,height,threads,masks)
            y,x = np.indices(layers.shape[:2],dtype='f')
            x += rect[0]-1023.5
            y += rect[1]
            # Bow the whole outer oval and bring the central upright and
            # crossing band forward. XY registration is unchanged throughout.
            mid = -38*(x/840)**2 + 8*np.sin(x*.012+y*.008)
            if i==0:
                mid += 31*np.exp(-(x/208)**2) + 23*np.exp(-((y-660)/121)**2)
                mid -= 12*np.cos(y*.006)
            else:
                mid += 14*np.sin(x*.016-y*.007) + 9*np.cos(y*.021)
            layers[:,:,1] = mid
            layers[:,:,2:] *= 1.65
            paths = sweeps[name]
            out.write(struct.pack('<6i2fi',i,0,*rect,0.,1.06,len(paths)))
            layers.tofile(out)
            for path in paths:
                out.write(struct.pack('<i',len(path)))
                np.asarray(path,dtype='<f4').tofile(out)
                tips.append([*path[-1][:2],path[-2][2]])
            records.append(dict(name=name,kind=0,rect=rect,drips=len(paths)))
    (WORK/'parts.json').write_text(json.dumps(records,indent=2))
    (WORK/'tips.json').write_text(json.dumps(tips))
    print('Toyota parts',len(records),'pendants',len(tips))


if __name__=='__main__':
    main()
