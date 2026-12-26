"""Build 2D domains of the individual parts, before solving their volume."""
from pathlib import Path
import re

import cv2 as cv
import numpy as np

from contours import BODY, DRIPS, GEMS, LETTERS, WEB

ROOT = Path(__file__).resolve().parents[1]
WORK = ROOT / '.work'
WORK.mkdir(exist_ok=True)
SOURCE = ROOT / 'photo_2026-12-26_15-15-06.jpg'
SIZE = 2048
cv.setNumThreads(4)


def blank():
    return np.zeros((SIZE, SIZE), 'uint8')


def stroke(path):
    """Closed polygons, with quadratic/cubic guides at occlusion boundaries."""
    tokens = re.findall(r'[MLQCZ]|-?\d+(?:\.\d+)?', path)
    it = iter(tokens)
    def point():
        return np.array([float(next(it)), float(next(it))])

    values = []
    for op in it:
        if op == 'M':
            values = [point()]
        elif op == 'L':
            values.append(point())
        elif op == 'Z':
            yield np.round(values).astype('int32')
        else:
            a, b, c = values[-1], point(), point()
            d = point() if op == 'C' else None
            u = np.linspace(0, 1, 100)[1:, None]
            v = 1 - u
            if d is not None:
                values.extend(v**3*a + 3*v*v*u*b + 3*v*u*u*c + u**3*d)
            else:
                values.extend(v*v*a + 2*v*u*b + u*u*c)


def guide(path):
    return cv.fillPoly(blank(), list(stroke(path)), 1)


def blur(m, s):
    return cv.GaussianBlur(m, (0, 0), s)


def kernel(r):
    return cv.getStructuringElement(cv.MORPH_ELLIPSE, (2*r+1, 2*r+1))


def clean(m, minimum, hole):
    # Four-connectivity ensures disjoint pieces don't hinge on a single vertex.
    for limit in minimum, hole:
        _, label, stats, _ = cv.connectedComponentsWithStats(m, connectivity=4)
        keep = stats[:, 4] >= limit
        keep[0] = False
        m = (~keep[label]).astype('uint8')
    return m


def tube(pts):
    a = blank()
    for s, t in zip(pts, pts[1:]):
        for x, y, r in np.linspace(s, t, int(np.linalg.norm(np.subtract(t[:2],s[:2])))+2):
            cv.circle(a, (round(x), round(y)), round(r), 1, -1)
    return a


def fit(domain, edge, part):
    x, y, w, h = cv.boundingRect(domain)
    extra = 32
    roi = np.s_[y-extra:y+h+extra,x-extra:x+w+extra]
    crop = domain[roi]
    d = cv.distanceTransform(crop,cv.DIST_L2,5) - cv.distanceTransform(1-crop,cv.DIST_L2,5)
    Y, X = np.indices(d.shape)
    Y, X = Y+y-extra, X+x-extra
    if part in [row[0] for row in LETTERS+GEMS]:
        delta = 4.25
        inside = 3.5
        if part in ('R1','A3'):
            delta = np.where((Y<243)|(Y>720), 3.2, 6.5)
        weight = 1.5
    else:
        # Dark occluded edges are constrained by the silhouettes, light ones by
        # the measured boundary. Small floating parts use their measured edge.
        delta = np.where((Y<1300)|(Y>1503), 22.0, 10.0)
        inside = np.where((Y<1290)|(Y>1510), 20.0, 3.0)
        if part == 'Core':
            delta = np.where((Y>1250)&(X>1414), 3, delta)
            delta = np.where((Y<765)&(X<822), 14, delta)
            delta = np.where((Y>1420)&(X>690)&(X<862), 3, delta)
            inside = np.where((X<570)&(Y>813), 5, inside)
        elif part in ('Inner joint', 'Far joint', 'Near joint'):
            delta = np.where(Y<1500, 3.0, delta)
        elif part.startswith('Fragment'):
            delta, inside = 19, 100
        elif part == 'Outlier':
            inside = 14
            delta = np.where((Y<1362)&(X>392), 12, 22)
        weight = 0.51
    hit = (edge[roi]+weight*d > 0) & (d > -delta)
    crop[:] = (hit | (d>inside)).astype('uint8')
    crop[:] = cv.morphologyEx(crop,cv.MORPH_CLOSE,kernel(2))
    min_area = 105 if y<450 else 280
    crop[:] = clean(crop,min_area,150 if y<450 else 1500)
    # Regularize subpixel glints along the edge. Only change the fitted region.
    crop[:] = blur(crop.astype('f'), 1.15 if y<450 else 1.35)>.46
    return domain


def build_domains(rgb):
    r, g, b = rgb.astype('f').transpose(2,0,1)
    mx = np.maximum(r,.5*(b+g))
    near, mid, far = (blur(mx,k) for k in (.82,6,19))
    # The halo near the rim has a large low-frequency component but very
    # little local contrast. Distinguish it from solid, dark polished steel.
    edge = (near*.81 + .24*mx + .35*(near-mid) - 16 -
            np.minimum(47, far*.67) - np.minimum(13, mid*.17))
    m = {}
    for name, z, thickness, path in LETTERS+GEMS+BODY:
        m[name] = fit(guide(path),edge,name)

    # Curved spikes in front of the raised top of the figure.
    clip = guide("""M692 587 L816 568 L845 598 L810 609 L784 630
                    L764 642 L730 658 L695 659 Z""")
    m['Core'] &= 1-clip
    m['I'] &= 1-guide("M697 659 L741 658 L751 697 L717 709 Z")
    # The long needle, two R spurs and right talon are almost black at the
    # centre. Use the illustrated profile, with its thin bright outside edge.
    for name, path in [
        ('A3', 'M1710 657 Q1756 690 1747 730 L1726 787 L1768 747 L1796 684 L1760 690 Z'),
        ('Outlier', 'M306 1465 L340 1527 L358 1548 L391 1491 Z'),
        ('Outlier', 'M344 1610 L328 1694 L344 1699 L358 1674 L399 1685 L371 1622 Z'),
        ('R1', 'M357 203 Q370 186 387 191 L397 149 L371 156 Z'),
        ('O', 'M818 366 L835 389 L825 431 L801 427 Z'),
        ('I', 'M720 589 Q756 681 816 713 Q751 683 720 589 Z'),
        ('T', 'M1000 544 Q1022 652 1027 765 Q1035 634 1050 540 Z'),
        ('R1', 'M129 345 Q160 388 202 397 L241 409 L233 467 Q184 440 129 345 Z'),
        ('R1', 'M128 553 Q165 610 202 601 L264 568 L257 711 Q198 651 161 614 Z'),
        ('A3', 'M1942 545 Q1917 617 1845 682 L1791 757 Q1817 677 1814 573 L1862 594 Z'),
    ]:
        m[name] |= guide(path)

    hang = blank()
    for group in DRIPS.values():
        for pts in group:
            hang |= tube(pts)
    # Trim the fitted shapes where a distinct thread begins.
    for name, group in DRIPS.items():
        for pts in group:
            x,y,r=pts[1]
            if pts[-1][2] == 0:
                mask = tube(pts[1:])
                boundary = cv.dilate(mask,kernel(2))
                boundary[:y+3] = 0
                raw = guide(next(p for n,_,_,p in LETTERS+GEMS+BODY if n==name))
                m[name] &= (1-boundary) | raw

    # Capture the silver hairlines that lie a few pixels beyond an estimated
    # rim. Closing between the ridge and its solid fills the dark chrome.
    for name in ['R1','A3','A1','T','D','I','O','M','U','Core','Outlier','Near joint']:
        x,y,w,h = cv.boundingRect(m[name])
        roi = np.s_[y-16:y+h+16,x-16:x+w+16]
        a = m[name][roi]
        gap = 14 if name in ('A3','R1','Core') else 7
        cand = ((mx[roi]>79)&(hang[roi]==0)&(edge[roi]>-5)).astype('uint8')
        row, col = np.indices(a.shape)
        row += y-16
        col += x-16
        if name == 'Core':
            cand[:36,:] = 0
        elif name=='R1':
            cand &= (row>649)|(row<197)|((col<237)&(row>475))
        elif name=='A3':
            cand &= (row>645)|(row<214)|((col>1848)&(row>296))
        elif name=='I':
            cand &= (row>566)&(row<658)
        elif name in ('D','U','M','A1','T','O'):
            cand &= (row<318)|(row>582)
        other = np.maximum.reduce([v[roi] for k,v in m.items() if k!=name])
        cand &= (1-other) & cv.dilate(a,kernel(gap))
        add = cv.morphologyEx(cand|a,cv.MORPH_CLOSE,kernel(7))
        a |= add & cv.dilate(cand,kernel(gap))
        a[:] = clean(a,128,88)
    # Identify the remaining continuous positive ridges behind the type. The
    # strands are closed separately, so the foreground contours stay round.
    known = np.maximum.reduce([*m.values(),hang])
    bridge = ((edge > -6) | (mx>45)).astype('uint8')
    bridge[705:] = 0
    bridge[:176] = 0
    bridge[605:,530:824] = 0
    bridge[:260,1120:1260] = 0
    bridge[:246,:402] = 0
    bridge[:246,1620:] = 0
    bridge[590:,:193] = 0
    bridge[590:,1832:] = 0
    bridge[526:,:192] = 0
    bridge[460:,1840:] = 0
    bridge &= 1-cv.dilate(known,kernel(1))
    bridge = cv.morphologyEx(bridge,cv.MORPH_CLOSE,kernel(2))
    bridge = clean(bridge,90,45)
    for path in WEB:
        plate = guide(path)
        plate &= ((edge > -10) | (mx>32)).astype('uint8')
        bridge |= cv.morphologyEx(plate,cv.MORPH_CLOSE,kernel(5))
    bridge = cv.dilate(bridge,kernel(2))
    bridge = clean(bridge,212,162)
    # Bright glints caught outside the initial silhouette belong to the
    # corresponding blade. Only actual bridges should have a separate depth.
    _,labels,stats,_ = cv.connectedComponentsWithStats(bridge)
    for x,y,name in [(493,254,'A1'),(1474,273,'U'),(1280,300,'A2'),
                     (1849,299,'A3'),(1873,385,'A3'),(438,662,'R1'),
                     (757,410,'I'),(710,464,'I'),(561,524,'A1')]:
        n = labels[y-5:y+6,x-5:x+6].max()
        if n and stats[n,4]<1500:
            add = (labels==n).astype('uint8')
            bridge[add>0] = 0
            m[name] |= add
            m[name] = cv.morphologyEx(m[name],cv.MORPH_CLOSE,kernel(5))
    supports = np.maximum.reduce([m[k] for k,*_ in LETTERS])
    # Continue each strand under the surrounding letter, then close its
    # section there. This keeps the web attached during oblique views.
    bridge |= cv.dilate(bridge,kernel(11)) & supports
    for path in [
        [(254,334,5),(311,365,5),(357,403,6)],
        [(379,296,12),(409,321,8),(472,321,8)],
        [(396,341,9),(425,365,8),(466,403,9)],
        [(404,411,8),(454,454,6),(491,411,5),(508,386,4)],
        [(551,385,6),(512,424,8),(482,451,8)],
        [(494,514,7),(553,530,5),(580,487,6)],
        [(591,409,7),(661,437,5),(678,413,6)],
        [(596,436,7),(650,502,5),(673,501,6)],
        [(659,342,6),(711,369,5),(751,357,5),(814,364,6)],
        [(728,519,8),(765,555,7),(801,537,8)],
        [(808,380,5),(842,410,4),(854,478,5),(872,475,7)],
        [(1248,364,6),(1279,408,7),(1327,441,6)],
        [(1513,358,5),(1577,337,4),(1621,322,6)],
        [(1540,513,8),(1583,500,6),(1627,455,8)],
        [(1629,342,9),(1674,318,8),(1725,311,11)],
        [(1632,367,6),(1697,389,5),(1741,392,5)],
        [(1721,483,8),(1752,538,4),(1813,536,9)],
        [(1693,618,8),(1749,603,8),(1817,570,9)],
        [(1694,638,8),(1777,704,9),(1799,695,11)],
    ]:
        bridge |= tube(path)
    m['Web'] = cv.morphologyEx(bridge,cv.MORPH_CLOSE,kernel(4))
    for name in m:
        x,y,w,h = cv.boundingRect(m[name])
        roi = np.s_[y-8:y+h+8,x-8:x+w+8]
        a = m[name][roi]
        sigma = 1.08 if name=='Web' else (1.85 if y<420 else 1.34)
        a[:] = clean((blur(a.astype('f'), sigma)>.46).astype('uint8'),97,128)
        if name=='Web':
            continue
        # The very tips of the blades should survive even this smoothing.
        for contour in cv.findContours(guide(next(p for k,_,_,p in LETTERS+GEMS+BODY if k==name))[roi],
                                       cv.RETR_EXTERNAL,cv.CHAIN_APPROX_SIMPLE)[0]:
            if y>440:
                break
            for ix,iy in contour[:,0]:
                if 3<ix<a.shape[1]-3 and 3<iy<a.shape[0]-3 and a[iy,ix]==0:
                    if np.max(rgb[y+iy-8,x+ix-8])>87 and a[iy-2:iy+3,ix-2:ix+3].sum()>1:
                        a[iy,ix] = 1
        a[:] = clean(a,110,120)
    # Restore the right and left points over the torso where different
    # letters, rather than background, are seen right behind their tips.
    m['I'] |= guide('M742 629 Q760 670 812 711 Q741 664 742 629 Z')
    m['R1'] |= guide('M225 471 Q190 524 201 573 L231 550 Z')
    return m, hang


def chart(domains, hang, rgb):
    # ID buffer in the native coordinate system for contour registration.
    index = np.zeros_like(rgb)
    palette = [(165,125,127),(185,161,120),(90,139,136),(79,97,133),(184,188,189)]
    for i,(name,mask) in enumerate(domains.items()):
        color = (87,49,45) if name=='Web' else palette[i%len(palette)]
        index[(mask>0)&(index.max(-1)==0)] = color
        _, _, stats, _ = cv.connectedComponentsWithStats(mask)
        print(f'{name:16} {np.sum(mask):7} {len(stats)-1:2}    ',stats[1:,4].tolist()[:8])
    index[hang>0] = (203,77,61)
    lum = rgb.max(axis=2)
    left = (index.max(-1)==0)&(lum>70)
    index[left] = (245,205,32)
    print('Unmapped >70', int(left.sum()),'of',int((lum>70).sum()))
    cv.imwrite(str(WORK/'layout.png'),index[:,:,::-1])


if __name__ == '__main__':
    rgb = cv.imread(str(SOURCE))[:,:,::-1]
    parts, threads = build_domains(rgb)
    chart(parts, threads, rgb)
