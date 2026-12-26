"""Sample the illustration in model space and write the fields for the sculptor."""
import json
import struct

import cv2 as cv
import numpy as np

from contours import BEDS, BODY, DRIPS, GEMS, LETTERS
from shapes import SIZE, SOURCE, WORK, build_domains, blur, chart, kernel

def smooth(x):
    x = np.clip(x, 0, 1)
    return x*x*(3-2*x)


def surface_maps(rgb, lower, threads, occupied):
    r, g, b = rgb.astype('f').transpose(2,0,1)/255
    # Trace the cast steel underneath white glints, without assigning chrome
    # to white adipose tissue. Classify the local colour, not just its value.
    chroma = (r-.48*g-.52*b)/(r+.10)
    tint = .42*blur(chroma,2.1) + .35*blur(chroma,5.6) + .23*blur(chroma,10)
    steel = smooth((.285-tint)*6.1)
    steel *= 1.-blur(lower.astype('f'),2.4)
    steel *= 1.-blur(threads.astype('f'),1.35)
    line = smooth((chroma-.33)*4)*smooth((.53-r)*3.1)
    shiny = smooth((g-.48)*2.0)
    # High-frequency response only. The underlying mesh carries the broader folds.
    height = np.log(.16 + .55*r + .28*g + .17*b)
    micro = np.clip((blur(height,.8)-blur(height,3.1))*.87,-.48,.48)
    rough = .295 - .16*steel - .067*line - .05*shiny - .037*micro
    maps = np.stack([.5+micro,rough,steel],axis=2)
    # Omit background JPEG noise outside the UV footprint with a 16-pixel
    # safety margin for filtering. Surface texels remain at full precision.
    maps[cv.dilate(occupied,kernel(16))==0] = (.5,.295,0.)
    # Metallic-roughness map for glTF. The unused R channel holds microrelief.
    cv.imwrite(str(WORK/'finish.png'), np.round(maps[:,:,::-1]*255).astype('uint8'),
               [cv.IMWRITE_PNG_COMPRESSION,8])
    return height,steel


def centerline(name,x,y):
    # All height conservation happens in X,Y. Tilt individual branches in
    # depth, keeping their exact registration from the front.
    if name in ('R1','A3'):
        side = (x-1024)/950
        offset = 27*np.sin(.012*y+side*1.8)-.175*(np.abs(x-1024)-685)
        return offset+22*np.cos(x*.015-y*.013)+19*np.sin(.008*y+.019*x)
    if name == 'Web':
        return 48.+40*np.cos((x-1000)*.0026)+14*np.sin(y*.017+x*.008)
    if name == 'T':
        return 28*np.cos((x-1028)*.013) + 14*np.cos(y*.014)-.046*(y-330)
    if name.startswith('Star'):
        return 14*np.cos(y*.032)
    if name == 'Core':
        return (-54*np.tanh((x-1440)*.006) + 32*np.sin(x*.006+y*.008)
                -77*smooth((1020-y)/430)-53*smooth((y-1270)/234))
    if name == 'Near joint':
        return .18*(y-1485)+22*np.sin(y*.019)
    if name == 'Inner joint':
        return 19*np.cos(.018*y)+.26*(x-798)
    if name == 'Far joint':
        return 16*np.cos(.023*y)-.26*(y-1500)
    if name == 'Outlier':
        return .35*(x-372)+36*np.sin(.013*y+.014*x)
    if name.startswith('Fragment'):
        return np.cos(x*.038+y*.018)*6
    return 17*np.cos(x*.021+y*.010)+19*np.sin(y*.016-x*.010) + .076*(y-406)


def shape_fields(name,domain,rect,metal,luminance,hidden,groups):
    l,t,w,h = rect
    roi = np.s_[t:t+h,l:l+w]
    mask = domain[roi].astype('f')
    matte = mask.copy()
    if name == 'Core':
        # Continue the flesh under the threads. Do not emboss their shadows
        # a second time into the body below them.
        matte[hidden[roi]>0] = 0
    bottom = name in {p[0] for p in BODY}
    coverage = blur(mask, 1.65 if bottom else (1.26 if name!='Web' else 1.04))
    yy,xx = np.indices(mask.shape, dtype='f')
    x,y = xx+l, yy+t
    base = centerline(name,x,y)
    if name=='Web':
        # Match the depth of neighbouring castings inside their footprints.
        # Blend across the negative space to create elbows behind each gap.
        total = np.zeros_like(base)
        depth = np.zeros_like(base)
        for k,z,_,_ in LETTERS:
            g = groups[k][roi]
            field = cv.distanceTransform(1-g,cv.DIST_L2,3)
            weight = np.exp(-.5*(field/14.)**2)
            depth += (centerline(k,x,y)+z-9)*weight
            total += weight
        match = (depth+.05*base)/(total+.05)
        follow = 1.-smooth((cv.distanceTransform(mask.astype('uint8'),cv.DIST_L2,3)-10.)/26.)
        base = base + .94*blur(follow*(match-base),14.5)
    grain = luminance[roi]*matte
    def band(s):
        return blur(grain,s)/np.maximum(.002,blur(matte,s))
    s,m,a,b = (band(q) for q in (1.8,4.1,9.7,22.5))
    if bottom:
        relief = 2.45*(s-m)+7.1*(m-a)+13.4*(a-b)
        back = 2.0*(s-m)+6.3*(m-a)+9.7*(a-b)
        # Add folds in the transverse direction to carry the contour around
        # the back. Large underlying muscle beds have their own directions.
        back += 3.2*np.sin(x*.065+y*.022)*np.cos(.052*y+.014*x)
        for cx,cy,rx,ry,degrees,rise,soft in BEDS.get(name,()):
            u,v = x-cx,y-cy
            c,d = np.cos(np.deg2rad(degrees)),np.sin(np.deg2rad(degrees))
            dist = ((c*u+d*v)/rx)**2+((c*v-d*u)/ry)**2
            relief += rise*smooth((1.2-dist)/(.42+soft*2.4))*(1.0-.33*np.minimum(dist,1.0))
            back += rise*.68*np.exp(-1.1*dist)
    else:
        factor = .9-.78*blur(metal[roi],3)
        relief = (1.5*(s-m)+4.6*(m-a)+6.9*(a-b))*factor
        back = relief*.56+1.1*np.sin(.065*x)*np.cos(.062*y+.02*x)
        if name.startswith('Star'):
            relief *= .12
    return np.stack([coverage,base,relief,back],axis=-1).astype('<f4')


def main():
    rgb = cv.imread(str(SOURCE))[:,:,::-1]
    assert rgb.shape == (SIZE,SIZE,3)
    masks, threads = build_domains(rgb)
    chart(masks,threads,rgb)
    lower = np.maximum.reduce([masks[n] for n,*_ in BODY])
    occupied = np.maximum.reduce([threads,*masks.values()])
    height, metal = surface_maps(rgb,lower,threads,occupied)
    rgb.tofile(WORK/'plate.rgb')
    cv.imread(str(WORK/'finish.png'))[:,:,::-1].tofile(WORK/'finish.rgb')
    foreground = np.maximum.reduce([threads,*(masks[n] for n,*_ in LETTERS)])
    foreground = cv.dilate(foreground,kernel(2))
    top = LETTERS+GEMS+[('Web',4,.95,None)]
    # Each mask gets its own Poisson solve. Keep a one-pixel grid on the
    # lettering and the thin tracery. The central hull is resampled in Z.
    records = []
    with open(WORK/'fields.bin','wb') as out:
        for index,(name,z,gain,_) in enumerate(top+BODY):
            if index<len(top):
                kind = 2 if name=='Web' else 1 if name.startswith('Star') else 0
            else:
                kind = 3 if index-len(top)<5 else 4
            mask = masks[name]
            l,t,w,h = cv.boundingRect(mask)
            rect = l-9,t-9,w+18,h+18
            layers = shape_fields(name,mask,rect,metal,height,foreground,masks)
            drips = DRIPS.get(name,[])
            header = struct.pack('<6i2fi',index,kind,*rect,float(z),float(gain),len(drips))
            out.write(header)
            layers.tofile(out)
            for path in drips:
                out.write(struct.pack('<i',len(path)))
                np.asarray(path,dtype='<f4').tofile(out)
            records.append(dict(name=name,kind=kind,rect=rect,drips=len(drips)))
    (WORK/'parts.json').write_text(json.dumps(records,indent=2))
    # Only dangling strands have a free pole. The remaining arcs join two solids.
    tips = [[*path[-1][:2],path[-2][2]] for group in DRIPS.values()
            for path in group if path[-1][2] == 0]
    (WORK/'tips.json').write_text(json.dumps(tips))
    print('Parts',len(records),'pendants',sum(p['drips'] for p in records))

if __name__=='__main__':
    main()
