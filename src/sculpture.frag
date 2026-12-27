#version 300 es
precision highp float;

in vec3 local;
in vec3 point;
in vec3 normal;
in vec3 restNormal;
in vec4 material;
in float pressure;
uniform sampler2D uPlate;
uniform sampler2D uFinish;
uniform vec3 uPose;
uniform bool uDrops;
uniform bool uThread;
uniform bool uToyota;
uniform int uSamples;
uniform vec4 uPath[24]; // rest-space points, distance down the surface
uniform vec4 uInk;      // drop radius, saturation, wet length, fresh glint
out vec4 pixel;
const vec3 lunar=vec3(.977,.988,1.014);
const vec3 wine=vec3(.30,.029,.017);
const vec3 warm=vec3(1.,.906,.845);

float sat(float x){return clamp(x,0.,1.);}
float sq(float k){return k*k;}
float soft(float k){return exp2(-k*k);}
vec2 turn(vec2 p,float a) {
    float c=cos(a),s=sin(a);
    return vec2(c*p.x-s*p.y,s*p.x+c*p.y);
}
vec3 orient(vec3 v) {
    v.xz=turn(v.xz,-uPose.x);
    v.yz=turn(v.yz,uPose.y);
    return v;
}
// The studio is stationary. Only the orientation of the actual surface
// and the direction to the viewer change the reflected ray.
vec3 studioRay(vec3 ray,vec3 p) {
    vec3 d=normalize(ray+p*.154);
    d.xz=turn(d.xz,.19);
    d.xy=turn(d.xy,.148);
    return d;
}
// Long studio reflectors, from the lighting rig of Король X–XI. Their
// finite endpoints and unequal widths are important on the curved blades.
float strip(vec3 r,vec3 a,vec3 b,float width,float len,float blur) {
    vec3 q=r-a;
    vec3 d=q-b*clamp(dot(q,b),-len,len);
    float k=width*width+blur;
    return exp2(-dot(d,d)/k)*width*inversesqrt(k);
}
float studio(vec3 d,float blur) {
    float key=strip(d,vec3(-.81,.49,.18),vec3(.045,-.26,.965),.139,.73,blur);
    float right=strip(d,vec3(.76,.19,.57),vec3(-.245,.97,.0),.097,.58,blur);
    float top=strip(d,vec3(-.101,.81,-.51),vec3(1.,.0,.0),.073,.62,blur);
    float floorLight=strip(d,vec3(.10,-.681,-.672),vec3(.98,-.12,.12),.102,.59,blur);
    float edge=strip(d,vec3(.35,-.61,.70),vec3(.78,.58,.20),.028,.38,blur);
    float bead=strip(d,vec3(-.406,-.76,.48),vec3(.67,-.13,.73),.049,.37,blur);
    float bank=soft((d.y-.88)*5.5)*(.31+.19*d.x);
    float pool=soft((d.x+.51)*4.)*soft((d.z-.71)*2.6)*.38;
    float wide=soft((d.x-.865)*4.2)*soft((d.z+.22)*2.)*.26;
    float L=.0014+.48*(bank+pool+wide)+.038*soft((d.y+.84)*4.)+.007*soft(d.y*4.);
    L+=key*2.87+right*2.39+top*3.44+floorLight*1.76+bead*1.53+edge*1.84;
    float spot=sat(dot(d,normalize(vec3(.25,.66,.85))));
    L+=pow(spot,49.)*.96+.26*pow(spot,9.);
    return L;
}
vec3 develop(vec3 c) {
    c=max(vec3(0.),c);
    vec3 y=clamp((c*(2.51*c+.03))/(c*(2.43*c+.59)+.14),0.,1.);
    return pow(y,vec3(.567));
}
float diffuse(vec3 n){
    float key=sat(dot(n,normalize(vec3(.39,.83,.45)))*.79+.21);
    float kick=sat(dot(n,normalize(vec3(-.84,.21,.31))));
    return .45+.54*key+.22*kick+.13*sat(n.z);
}
// Match the red midtones of the two casts to the RadioTrauma fibres.
// Work on the base material, before adding reflections. The lettering
// already has warmer shadows and needs less correction than the oval.
vec3 toyotaTissue(vec3 c,float id) {
    float red=max(0.,c.r-c.g);
    float tissue=smoothstep(.08,.26,red)*(1.-smoothstep(.30,.68,c.g));
    tissue*=smoothstep(.07,.26,c.g/max(.001,c.r));
    vec2 correction=id<.5 ? vec2(.08,.22) : vec2(.04,.08);
    float rg=correction.x*red;
    float gb=correction.y*max(0.,.16*red-(c.g-c.b));
    // Reduce R-G and restore G-B while keeping the plate's luma.
    return c+tissue*(vec3(-rg,0.,-gb)+(.2126*rg+.0722*gb));
}
// The source already contains wet highlights. Give tissue one soft, bounded
// GGX lobe, broadening it where a pixel covers multiple surface orientations.
float tissueSheen(vec3 n,vec3 eye,float moisture,float variance) {
    vec3 key=normalize(vec3(.32,1.29,1.94));
    vec3 halfDir=normalize(eye+key);
    float nh2=sq(sat(dot(n,halfDir)));
    float a2=sq(mix(.38,.245,moisture));
    float width=a2+min(.12,variance);
    float lobe=sq(a2/(1.-nh2+width*nh2));
    return (.052+.055*moisture)*lobe*sat(dot(n,key));
}
// Surface gradient bump mapping. Normalise by the local footprint, so
// microrelief stays the same physical size at any zoom or resolution.
vec3 bump(vec3 n,vec3 p,float height) {
    vec3 dx=dFdx(p),dy=dFdy(p);
    vec3 sx=cross(dy,n),sy=cross(n,dx);
    float det=dot(dx,sx);
    vec3 gradient=sx*dFdx(height)+sy*dFdy(height);
    vec3 slope=sign(det)*gradient/max(abs(det),1.e-9);
    // Avoid a flipped highlight where a thin triangle turns edge-on.
    return normalize(n-slope*inversesqrt(1.+12.*dot(slope,slope)));
}
vec3 crossGrain(vec3 p,vec3 n,float axis){
    // Fit two transverse charts to solid regions of the original material.
    // Chart directions follow the side and end fibres in object space.
    // Position determines the texel. A changing normal must never slide
    // a strip of pale tissue across the surface as a joint bends.
    float depth=6.*p.z+.22*axis;
    vec2 end=vec2(.451-.27*p.y+.093*p.z+.028*p.x,.58+.045*tanh(depth+p.y*.8-p.x*.27));
    vec2 side=vec2(.493+.228*p.x+.085*p.z,.583-.043*tanh(depth-p.x*.56+p.y*.26));
    if(uToyota) {
        // Continuous tissue along the crown and the central crossing.
        float z=axis*inversesqrt(max(.026,1.-axis*axis))*.035;
        end=vec2(.5+.063*sin(p.y*5.+p.x),.132-.012*tanh(z*9.+p.x*.66));
        side=vec2(.49+.041*sin(p.x*6.+p.y),.334+.013*tanh(z*10.-p.y*.65));
    }
    vec3 a=texture(uPlate,end).rgb;
    vec3 b=texture(uPlate,side).rgb;
    float weight=smoothstep(.1,.9,sq(n.y)/max(.001,sq(n.x)+sq(n.y)));
    vec3 fiber=mix(a,b,weight);
    return fiber*(1.-.17*smoothstep(.46,.88,fiber.g));
}
float behind(vec2 q) {
    // The model includes actual droplets in front of the raised shoulder.
    // Their photographic shadows belong to those droplets alone.
    float a=1.-smoothstep(3.,8.,abs(q.x-613.));
    float b=1.-smoothstep(5.,10.,abs(q.x-762.));
    float c=1.-smoothstep(3.,8.,abs(q.y-662.-(q.x-747.)*.76));
    c*=smoothstep(735.,748.,q.x)*(1.-smoothstep(799.,818.,q.x));
    float d=(1.-smoothstep(9.,22.,abs(q.x-825.)))*(1.-smoothstep(685.,710.,q.y));
    return max(max(a,b)*(1.-smoothstep(809.,827.,q.y)),max(c,d));
}
// Fresh blood is lit independently of the projected photograph. Absorption
// is strongest through the centre, with a red transmitted caustic below
// and a narrow reflection of the same softboxes as the wet sculpture.
vec4 blood(vec3 n,vec3 eye,vec3 p) {
    float facing=sat(dot(n,eye));
    vec3 d=studioRay(reflect(-eye,n),p);
    float footprint=dot(dFdx(d),dFdx(d))+dot(dFdy(d),dFdy(d));
    float glint=studio(d,.008+.023*material.r+min(.052,.07*footprint));
    float edge=pow(1.-facing,3.);
    float through=soft((facing-.48)*3.25)*(.46+.54*sat(.37-n.y));
    float caustic=pow(sat(dot(n,normalize(vec3(.32,-.77,.65)))),9.);
    vec3 c=vec3(.251,.028,.034)*(.67+.52*diffuse(n));
    c+=vec3(.25,.032,.023)*through+vec3(.21,.023,.014)*caustic;
    c+=vec3(.22,.09,.07)*edge;
    c*=1.-.25*material.r;
    c*=1.-material.a*(.29+.059*sin(local.y*126.+local.x*72.));
    c+=warm*(.38+.19*edge)*glint/(1.+.36*glint)*(1.-.69*material.r);
    return vec4(c,smoothstep(.60,1.08,c.r));
}

// Evaluate the liquid on the original triangles. A union of tapered segments
// keeps the whole footprint when a later drop pushes the front further down.
vec4 traceBlood(vec3 n0,vec3 p,vec3 eye) {
    vec3 q=local*1024.;
    float r=uInk.x, load=uInk.y;
    float seed=sin(uPath[0].x*.587+uPath[0].z*.39);
    float broad=sin(dot(q,vec3(.21,-.24,.14)))+.6*cos(dot(q,vec3(.67,.26,-.33)));
    float grain=sin(dot(q,vec3(1.12,-.43,-.82)))*cos(dot(q,vec3(-.69,.94,.37)));
    float centre=length(q-uPath[0].xyz);
    float basin=centre-r*(1.10+.28*load+.22*seed+.16*broad+.068*grain);
    float channel=1e4;
    vec3 ridge=q-uPath[0].xyz;
    vec4 a=uPath[0];
    for(int i=1;i<24;i++) {
        if(i>=uSamples || a.w>=uInk.z)break;
        vec4 b=uPath[i];
        vec3 axis=b.xyz-a.xyz;
        float end=sat((uInk.z-a.w)/max(.01,b.w-a.w));
        float t=clamp(dot(q-a.xyz,axis)/max(.001,dot(axis,axis)),0.,end);
        float s=mix(a.w,b.w,t);
        float waviness=.081*sin(s*.17+uPath[0].y)+.06*cos(s*.36+uPath[0].z);
        float width=r*(.36+.18*load+waviness+.08*seed+.60*exp2(-s/(1.85*r)));
        vec3 offset=q-a.xyz-axis*t;
        float clearance=length(offset)-width;
        if(clearance<channel) {
            channel=clearance;
            ridge=offset;
        }
        a=b;
    }
    channel-=r*(.057*broad+.024*grain);
    float h=sat(.5+.5*(basin-channel)/r);
    float dist=mix(basin,channel,h)-r*h*(1.-h);
    // Sparse, irregular pinpricks just outside the initial splash.
    vec3 fleck=sin(q.yzx*.69+q.zxy*.28+q.xyz*.09);
    float scatter=(2.24-fleck.x-fleck.y-fleck.z)*1.6;
    dist=min(dist,max(scatter,centre-r*(2.27+.38*load+.26*seed)));
    float aa=clamp(.63*fwidth(dist),.42,2.3);
    float opacity=1.-smoothstep(-aa,aa,dist);
    float depth=sat(-dist/(.62*r));
    vec3 slope=mix(q-uPath[0].xyz,ridge,h);
    slope-=n0*dot(n0,slope);
    vec3 n=orient(normalize(n0+slope*(.65+.63*h)/r+sin(q*.21)*.047));
    vec3 d=studioRay(reflect(-eye,n),p);
    float shine=studio(d,.012+.009*(1.-uInk.w));
    vec3 red=mix(vec3(.565,.053,.032),vec3(.275,.014,.019),depth);
    red*=(.57+.43*diffuse(n))*(1.-.10*load+.052*broad);
    red+=vec3(.084,.017,.012)*pow(1.-sat(dot(eye,n)),2.8);
    red+=warm*(.25+.11*uInk.w)*shine/(1.+.39*shine);
    float foot=1.-smoothstep(.0,.8,dist/r);
    return vec4(red,opacity*(.48+.29*depth+.08*load+.09*foot));
}
void main() {
    float id=floor(material.b*255.+.5);
    float lower=step(13.5,id);
    float pendant=material.a;
    float rms=material.g;
    float nativeZ=material.r*2.-1.;
    vec3 n0=normalize(normal);
    vec3 p=point;
    float facing=cos(uPose.x)*cos(uPose.y);
    float lens=.176*smoothstep(.0,.36,1.-facing);
    vec3 eye=normalize(vec3(0.,0.,1.)-p*lens);
    if(uDrops) {
        pixel=blood(orient(n0),eye,p);
        if(uThread) {
            vec3 root=texture(uPlate,vec2(.5)+local.xy*vec2(.5,-.5)).rgb;
            pixel.rgb=mix(root,pixel.rgb,.18+.82*material.g);
        }
        return;
    }
    if(uSamples>0) {
        pixel=traceBlood(n0,p,eye);
        return;
    }
    float drift=sqrt(max(0.,1.-facing));
    float travel=smoothstep(.003,.53,drift);
    float turnAway=smoothstep(.16,.96,drift);
    vec2 uv=vec2(.5)+local.xy*vec2(.5,-.5);
    vec2 atlas=2048.*uv;
    vec3 plate=texture(uPlate,uv).rgb;
    vec2 shifted=uv+vec2(18.,18.)/2048.;
    if(id==14. && atlas.y<850.) {
        float hide=behind(atlas);
        vec3 under=textureLod(uPlate,shifted,1.).rgb;
        plate=mix(plate,under,hide);
    }
    vec3 rest=normalize(restNormal);
    float wet=smoothstep(.24,.65,plate.r-.63*plate.g);
    float side=1.-smoothstep(.06,.64,abs(rest.z));
    float glimpse=smoothstep(.012,.36,drift);
    float sleeve=1.-smoothstep(.70,.976,abs(nativeZ));
    float section=max(sleeve,1.-smoothstep(.19,.66,abs(rest.z)));
    float through=glimpse*section;
    // At a silhouette the plate's pale edge meets the black background.
    // Check the colour just inside that edge before extending metal over
    // the side wall. Both coordinates are independent of the camera.
    vec3 coat=texture(uFinish,uv).rgb;
    vec2 inset=uv+vec2(-rest.x,rest.y)*(13./2048.);
    vec3 inside=textureLod(uPlate,inset,2.6).rgb;
    float tint=(inside.r-.5*(inside.g+inside.b))/(inside.r+.065);
    float organic=smoothstep(.105,.23,tint)*smoothstep(.10,.36,inside.r);
    // Broad, warm, pale regions are fat even when the highlight itself is
    // almost white. The same mip gives the shadow level on the side walls.
    vec3 region=textureLod(uPlate,uv,4.).rgb;
    float pale=smoothstep(.54,.73,region.g)*smoothstep(.035,.11,region.r-region.b);
    float steel=coat.b*(1.-lower)*(1.-pendant)*(1.-organic*section);
    steel*=1.-pale;
    if(id==11. || id==12.) steel=max(steel,.94*(1.-pendant));
    float chrome=mix(steel,1.,uPose.z);
    vec3 grain=crossGrain(local,rest,nativeZ);
    float flesh=uToyota?1.-steel:lower;
    // Decide once in the rest frame which texels wrap around the edge.
    // Crossfading two unrelated fibres with yaw makes a pale vein turn
    // into a dark patch in mid-rotation, even under perfectly fixed light.
    float front=abs(rest.z)+.13*smoothstep(.34,.63,region.r);
    float wall=section*(1.-smoothstep(.18,.57,front));
    float transverse=wall*flesh*(1.-pendant);
    // The original frontal shadows still inform the underside of the new
    // transverse charts. Use their broad value only, not the edge stripes.
    float wrap=mix(.75,1.,smoothstep(.08,.48,region.r));
    vec3 color=mix(plate,grain*wrap,transverse);
    vec3 filigree=mix(vec3(.095,.052,.049),vec3(.39,.074,.045),wet);
    filigree=mix(filigree,inside*.84,organic);
    color=mix(color,filigree,wall*(1.-flesh)*.56);
    if(id==13.) color=mix(color,mix(grain,wine,.42),.44*wall);
    color=mix(color,wine,pendant*(.17+.56*turnAway));
    // Derive tension from the registered material, sparing fat, blood
    // and chrome. Toyota's contraction changes relief and sheen only.
    float muscle=smoothstep(.10,.32,color.r-color.g)*smoothstep(.12,.40,color.r);
    float tension=clamp(pressure*9.,-.1,1.)*muscle*(1.-chrome)*(1.-pendant);
    if(uToyota)color=mix(color,toyotaTissue(color,id),1.-pendant);
    else color*=1.-vec3(.018,.105,.080)*tension;
    // A very fine local distortion breaks the perfect mathematical line of a
    // strip light. It is bound to object space, including the reverse side.
    vec3 fine=sin(local*vec3(62,54,79)+local.zxy*33.)+
        .44*sin(local.zxy*vec3(169,188,223)+local.yzx*79.);
    float amplitude=mix(.58,.046,chrome)*(1.-.09*tension);
    float grainHeight=dot(grain,vec3(.44,.36,.20))-.45;
    float height=mix((coat.r-.5)*(1.-side*.72),grainHeight,transverse)*amplitude*(1.-.78*pendant)/1024.;
    // Sample the texture in rest space, but take its surface gradient on
    // the posed mesh so highlights turn with the joint beneath them.
    vec3 surface=orient(n0);
    vec3 n=normalize(bump(surface,p,height)+orient(fine)*mix(.014,.004,chrome));
    // Estimate subpixel normal variation before bump mapping. Taking the
    // derivative of a derivative is undefined and can sparkle on rotation.
    vec3 dx=dFdx(surface),dy=dFdy(surface);
    float variance=dot(dx,dx)+dot(dy,dy);
    float ao=.18+.82*rms;
    vec3 neutral=vec3(rest.xy,abs(rest.z));
    float gain=clamp(diffuse(surface)/diffuse(neutral),.59,1.54);
    color*=mix(1.,sqrt(gain),.88);
    color*=mix(1.,.53+.47*ao,travel);
    color*=mix(1.,.59+.41*diffuse(surface),turnAway);

    // Keep the fine glints of the photo. Suppress doubled white spots on
    // bright fibres and on the nearly tangent sides of the sculpture.
    float moisture=sat(.57*wet+.43*(1.-smoothstep(.212,.315,coat.g))+.09*tension);
    float highlight=smoothstep(.63,.98,plate.b);
    color*=1.-.14*highlight*travel;
    // Relight the bent muscle relative to the undeformed surface in the
    // same camera pose. Remove only the pale excess of an old glint as
    // the patch turns away. The broad lobe rolls across the new contour.
    // Both differences vanish at rest and on the rigid fittings.
    vec3 unbent=orient(rest);
    float skin=(1.-lower)*(1.-chrome)*(1.-pendant)*smoothstep(.14,.50,plate.r);
    float roll=tissueSheen(surface,eye,moisture,variance)
              -tissueSheen(unbent,eye,moisture,variance);
    float glint=clamp(plate.b-region.b,0.,.26)*smoothstep(.36,.87,plate.b);
    float away=sat(dot(unbent-surface,normalize(vec3(.32,1.29,1.94)))*3.8);
    float shade=clamp(diffuse(surface)-diffuse(unbent),-.24,.24);
    color*=1.+skin*.39*shade;
    color+=warm*skin*(.68*roll*ao*(1.-.54*highlight)-.45*glint*away);
    float sheen=tissueSheen(n,eye,moisture,variance);
    sheen*=smoothstep(.06,.46,dot(surface,eye))*(1.-.68*highlight);
    color+=warm*sheen*ao*(1.-sat(color.r)*.73);

    // Reserve strip reflections for actual metal and the chrome override.
    vec3 d=studioRay(reflect(-eye,n),p);
    float rough=mix(max(.20,coat.g),.145,uPose.z);
    float blur=.0035+.056*rough*rough+min(.055,variance*.32);
    float gloss=studio(d,blur);
    float rim=1.-sat(dot(n,eye));
    float edge=pow(rim,3.6)*(.20+.28*sat(n.y))+.21*pow(rim,11.);
    float red=strip(d,vec3(.78,-.18,-.56),vec3(-.19,.91,-.26),.15,.78,blur);
    vec3 spill=vec3(.135,.022,.014)*red*(1.-uPose.z);
    vec3 silver=develop((lunar*(gloss+edge)+spill)*ao*ao);
    float silverMix=max(.045+.71*smoothstep(.018,.72,drift)+.15*turnAway,.83*through);
    color=mix(color,mix(plate,silver,silverMix),steel);
    color=mix(color,silver,uPose.z);
    float glow=smoothstep(.59,1.06,max(max(color.r,color.g),color.b));
    pixel=vec4(color,glow);
}
