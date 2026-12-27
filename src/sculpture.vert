#version 300 es
precision highp float;

layout(location=0) in vec3 aPosition;
layout(location=1) in vec3 aNormal;
layout(location=2) in vec4 aSurface;
layout(location=3) in vec3 aCentre;
layout(location=4) in vec4 aProfile;
layout(location=5) in vec3 aAxis;
layout(location=6) in vec4 aAnchor;
layout(location=7) in vec4 aSkin;
layout(location=8) in vec4 aMotion;  // XYZ and one-based letter id
layout(location=9) in vec4 aTissue;  // normal delta and local pressure
layout(location=10) in vec4 aCurlA;  // first torsion and fibre coordinate
layout(location=11) in vec4 aTissueA;
layout(location=12) in vec4 aCurlB;
layout(location=13) in vec4 aTissueB;
uniform vec4 uHorse[42]; // three affine rows per bone
uniform bool uDrops;
uniform bool uThread;
uniform bool uToyota;
uniform highp sampler2D uStrands;
uniform vec3 uHeart;      // upright, sling and outer cuff
uniform vec4 uLetter[22]; // two sets of weights per letter
uniform vec3 uPose;       // yaw, pitch, chrome
uniform vec4 uView;       // projected half extents, pan
out vec3 local;
out vec3 point;
out vec3 normal;
out vec3 restNormal;
out vec4 material;
out float pressure;

vec2 turn(vec2 p,float a) {
    float c=cos(a),s=sin(a);
    return vec2(c*p.x-s*p.y,s*p.x+c*p.y);
}
vec3 orient(vec3 v) {
    v.xz=turn(v.xz,-uPose.x);
    v.yz=turn(v.yz,uPose.y);
    return v;
}
// Rotate +Y onto the incident surface normal without spinning the meniscus.
vec3 alignDrop(vec3 v) {
    vec3 k=vec3(aAxis.z,0.,-aAxis.x);
    vec3 d=cross(k,v);
    return v+d+cross(k,d)/(1.+aAxis.y);
}
void liquid() {
    float y=aPosition.y, u=max(0.,y), cube=u*u*u;
    float radius=aProfile.x, height=aProfile.y, tail=aProfile.z;
    float pinch=.88*aProfile.w;
    float waist=1.-pinch*cube*u;
    vec3 q=aPosition*(radius*waist);
    q.y=height*y+tail*cube*cube;
    float flattening=1.-smoothstep(.15,.78,height/radius);
    // The rim follows small ridges in the material as the drop spreads.
    float ridge=sin(dot(q.xz,vec2(.34,.42))+aCentre.x)
               +.6*cos(dot(q.xz,vec2(.49,-.19))+aCentre.z);
    q.xz*=1.+.105*flattening*ridge;
    q.y+=height*.14*flattening*ridge;
    // Analytic derivatives of the meridian keep the highlight continuous
    // across the transition from the very fine neck to the heavy bulb.
    vec3 n=aPosition*(height+6.*tail*cube*u*u);
    n.y=radius*(y*waist+4.*pinch*cube*(1.-y*y));
    normal=alignDrop(normalize(n)+flattening*vec3(.12*ridge,0.,.08*sin(q.z*.38)));
    local=(aCentre+alignDrop(q))/1024.;
    material=vec4(flattening,0.,0.,0.);
}
// The ring centres and radii describe the entire hanging volume, including
// its bulb. The neighbouring rings give the surface slope even on a bend.
void strand() {
    int row=int(aPosition.y), last=textureSize(uStrands,0).x-1;
    ivec2 uv=ivec2(row,gl_InstanceID);
    vec4 c=texelFetch(uStrands,uv,0);
    vec2 ray=aPosition.xz;
    local=(c.xyz+c.w*vec3(ray.x,0.,ray.y))/1024.;
    if(row==0 || row==last)normal=vec3(0.,row==0?1.:-1.,0.);
    else {
        vec4 d=texelFetch(uStrands,uv+ivec2(1,0),0)-texelFetch(uStrands,uv-ivec2(1,0),0);
        normal=normalize(vec3(ray.x,(d.w+dot(ray,d.xz))/max(.00001,-d.y),ray.y));
    }
    material=vec4(0.,smoothstep(3.,19.,aPosition.y),0.,1.-smoothstep(24.,32.,aPosition.y));
}
// Skin in rest space. Texture coordinates and stain paths stay fixed on the
// surface. Normals follow the inverse transpose of the blended transforms.
vec3 horse(vec3 p,inout vec3 n) {
    int a=int(aSkin.x), b=int(aSkin.y);
    vec2 w=aSkin.zw/255.;
    vec4 x=mix(uHorse[a],uHorse[b],w.x);
    vec4 y=mix(uHorse[a+1],uHorse[b+1],w.x);
    vec4 z=mix(uHorse[a+2],uHorse[b+2],w.x);
    vec4 q=vec4(p*1024.,1.);
    vec3 mapped=vec3(dot(x,q),dot(y,q),dot(z,q))/1024.;
    mat3 cofactors=mat3(cross(y.xyz,z.xyz),cross(z.xyz,x.xyz),cross(x.xyz,y.xyz));
    n=mix(n,n*cofactors,w.y);
    return mix(p,mapped,w.y);
}

// Both rigs use three precomputed displacement and normal fields.
// Emblem modes are compatible elastic responses of the same volume.
// Letter modes are alternative contractions of each individual fibre.
vec3 muscle(vec3 p,inout vec3 n,vec3 weights) {
    vec3 delta=mat3(aMotion.xyz,aCurlA.xyz,aCurlB.xyz)*weights;
    vec4 response=mat3x4(aTissue,aTissueA,aTissueB)*weights;
    n=normalize(n+response.xyz);
    pressure=.11*response.w;
    return p+delta/(512.*1024.);
}
void main() {
    pressure=0.;
    if(uThread) strand();
    else if(uDrops) liquid();
    else {
        local=aPosition/32768.;
        normal=aNormal;
        material=aSurface;
    }
    vec3 posed=local;
    restNormal=normal;
    if(uDrops)posed+=aAnchor.xyz/1024.;
    else if(uToyota && material.b*255.<.5) {
        posed=muscle(local,normal,uHeart);
    } else if(!uToyota && material.b*255.>13.5) {
        if(aSkin.w>0.)posed=horse(local,normal);
    } else if(aMotion.w>0.) {
        int first=2*(int(aMotion.w)-1);
        vec3 weights=mix(uLetter[first].xyz,uLetter[first+1].xyz,aCurlA.w/32767.);
        posed=muscle(local,normal,weights*(1.-uPose.z));
    }
    vec3 p=orient(posed);
    point=p;
    // The front is registered to the plate. Ease into perspective off-axis.
    float lens=.176*smoothstep(.0,.36,1.-cos(uPose.x)*cos(uPose.y));
    float w=1.-lens*p.z;
    gl_Position=vec4(uView.xy*p.xy+uView.zw*w,-p.z*.61*w,w);
}
