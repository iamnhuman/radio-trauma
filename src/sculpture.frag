#version 300 es
precision highp float;

in vec3 local;
in vec3 normal;
in vec4 material;
uniform sampler2D uPlate;
uniform sampler2D uFinish;
uniform vec4 uPose;
uniform bool uDrops;
uniform int uSamples;
uniform vec4 uPath[24]; // rest-space points, distance down the surface
uniform vec4 uInk;      // drop radius, saturation, wet length, fresh glint
out vec4 pixel;
const vec3 lunar=vec3(.977,.988,1.014);
const vec3 wine=vec3(.30,.029,.017);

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
// Surface gradient bump mapping. Normalise by the local footprint, so
// microrelief stays the same physical size at any zoom or resolution.
vec3 bump(vec3 n,vec3 p,float height) {
    vec3 dx=dFdx(p),dy=dFdy(p);
    vec3 sx=cross(dy,n),sy=cross(n,dx);
    float det=dot(dx,sx);
    vec3 gradient=sx*dFdx(height)+sy*dFdy(height);
    return normalize(n-sign(det)*gradient/max(abs(det),1.e-9));
}
vec3 crossGrain(vec3 p,vec3 n,float axis){
    // Fit two transverse charts to solid regions of the original material.
    // Chart directions follow the side and end fibres in object space.
    float z=axis*inversesqrt(max(.026,1.-axis*axis))*.035;
    vec2 end=vec2(.45-.298*p.y+.05*n.x+.06*p.z,.586-.079*tanh(z*5.65+p.y*.38));
    vec2 side=vec2(.49+.24*p.x+.063*p.z,.584+.073*tanh(z*6.6-p.x*.43));
    vec3 a=texture(uPlate,end).rgb;
    vec3 b=texture(uPlate,side).rgb;
    float weight=smoothstep(.1,.9,sq(n.y)/max(.001,sq(n.x)+sq(n.y)));
    return mix(a,b,weight);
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
    vec3 d=normalize(reflect(-eye,n)+p*.154);
    d.xz=turn(d.xz,.19+.50*uPose.z);
    d.xy=turn(d.xy,.148-.21*uPose.z);
    float footprint=dot(dFdx(d),dFdx(d))+dot(dFdy(d),dFdy(d));
    float glint=studio(d,.0045+.023*material.r+min(.045,.053*footprint));
    float edge=pow(1.-facing,3.);
    float through=soft((facing-.48)*3.25)*(.46+.54*sat(.37-n.y));
    float caustic=pow(sat(dot(n,normalize(vec3(.32,-.77,.65)))),9.);
    vec3 c=vec3(.251,.028,.034)*(.67+.52*diffuse(n));
    c+=vec3(.25,.032,.023)*through+vec3(.21,.023,.014)*caustic;
    c+=vec3(.22,.09,.07)*edge;
    c*=1.-.25*material.r;
    c+=vec3(1.,.919,.86)*(.45+.29*edge)*glint/(1.+.24*glint)*(1.-.69*material.r);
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
    vec3 d=normalize(reflect(-eye,n)+p*.154);
    d.xz=turn(d.xz,.19+.50*uPose.z);
    d.xy=turn(d.xy,.148-.21*uPose.z);
    float shine=studio(d,.005+.006*(1.-uInk.w));
    vec3 red=mix(vec3(.565,.053,.032),vec3(.275,.014,.019),depth);
    red*=(.57+.43*diffuse(n))*(1.-.10*load+.052*broad);
    red+=vec3(.084,.017,.012)*pow(1.-sat(dot(eye,n)),2.8);
    red+=vec3(1.,.88,.8)*(.34+.15*uInk.w)*shine/(1.+.28*shine);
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
    vec3 p=orient(local);
    float facing=cos(uPose.x)*cos(uPose.y);
    float lens=.176*smoothstep(.0,.36,1.-facing);
    vec3 eye=normalize(vec3(0.,0.,1.)-p*lens);
    if(uDrops) {
        pixel=blood(orient(n0),eye,p);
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
    vec3 coat=texture(uFinish,uv).rgb;
    float steel=coat.b*(1.-lower)*(1.-pendant);
    if(id==11. || id==12.) steel=max(steel,.94*(1.-pendant));
    float chrome=mix(steel,1.,uPose.w);
    float wet=smoothstep(.24,.65,plate.r-.63*plate.g);
    float side=1.-smoothstep(.06,.64,abs(n0.z));
    float glimpse=smoothstep(.007,.245,drift);
    float sleeve=1.-smoothstep(.70,.976,abs(nativeZ));
    float section=max(sleeve,1.-smoothstep(.19,.66,abs(n0.z)));
    float through=glimpse*section;
    vec3 grain=crossGrain(local,n0,nativeZ);
    float transverse=through*lower*(1.-pendant);
    // The original frontal shadows still inform the underside of the new
    // transverse charts. Use their broad value only, not the edge stripes.
    float ambient=textureLod(uPlate,uv,4.).r;
    float wrap=mix(.75,1.,smoothstep(.08,.48,ambient));
    vec3 color=mix(plate,grain*wrap,transverse);
    vec3 filigree=mix(vec3(.095,.052,.049),vec3(.39,.074,.045),wet);
    color=mix(color,filigree,through*(1.-lower)*.56);
    if(id==13.) color=mix(color,mix(grain,wine,.42),.44*glimpse);
    color=mix(color,wine,pendant*(.17+.56*turnAway));
    // A very fine local distortion breaks the perfect mathematical line of a
    // strip light. It is bound to object space, including the reverse side.
    vec3 fine=sin(local*vec3(62,54,79)+local.zxy*33.)+
        .44*sin(local.zxy*vec3(169,188,223)+local.yzx*79.);
    float amplitude=mix(1.38,.061,chrome);
    float grainHeight=dot(grain,vec3(.44,.36,.20))-.45;
    float height=mix((coat.r-.5)*(1.-side*.72),grainHeight,transverse)*amplitude*(1.-.78*pendant)/1024.;
    vec3 base=bump(n0,local,height);
    base=normalize(base+fine*mix(.037,.0065,chrome));
    vec3 n=orient(base);
    float ndv=sat(dot(n,eye));
    float rim=1.-ndv;
    vec3 ray=reflect(-eye,n);
    vec3 d=normalize(ray+p*.154);
    d.xz=turn(d.xz,.19+.50*uPose.z);
    d.xy=turn(d.xy,.148-.21*uPose.z);
    float rough=mix(coat.g,.124,uPose.w);
    float footprint=dot(dFdx(d),dFdx(d))+dot(dFdy(d),dFdy(d));
    float blur=.0011+.043*rough*rough+min(.016,footprint*.063);
    float gloss=studio(d,blur);
    float fresnel=pow(rim,3.6);
    float edge=fresnel*(.24+.32*sat(n.y))+.33*pow(rim,13.);
    float ao=.18+.82*rms;
    float red=strip(d,vec3(.78,-.18,-.56),vec3(-.19,.91,-.26),.115,.78,blur);
    vec3 silver=develop((lunar*(gloss+edge)+vec3(.21,.025,.016)*red*(1.-uPose.w))*ao*ao);
    vec3 neutral=vec3(n0.xy,abs(n0.z));
    float gain=clamp(diffuse(n)/max(.41,diffuse(neutral)),.42,1.72);
    color*=mix(1.,sqrt(gain),.92);
    color*=mix(1.,.50+.50*ao,travel);
    color*=mix(1.,.57+.43*diffuse(n),turnAway);
    // Preserve fine pale veins under the surface and let only their wet
    // clearcoat move with the viewer and the studio lamp.
    float highlight=smoothstep(.67,1.,plate.b);
    color*=1.-.19*highlight*travel;
    float glint=max(0.,gloss-.028);
    float skinSpec=(.032+.082*glimpse+.055*wet+.076*pendant)*glint;
    color+=vec3(1.,.967,.933)*ao*(skinSpec+edge*(.109+.22*travel));
    color+=vec3(.072,.012,.009)*fresnel*turnAway;
    float silverMix=max(.098+.722*travel+.18*turnAway,.94*through);
    vec3 steelColor=mix(plate,silver,silverMix);
    color=mix(color,steelColor,steel);
    // Match the photographed key at rest, then progressively hand it off to
    // the live rig. All colours are evaluated on the visible surfaces.
    color=mix(plate,color,.16+.84*smoothstep(.001,.155,drift));
    color=mix(color,silver,uPose.w);
    float glow=smoothstep(.59,1.06,max(max(color.r,color.g),color.b));
    pixel=vec4(color,glow);
}
