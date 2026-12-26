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
uniform vec4 uHorse[42]; // three affine rows per bone
uniform bool uDrops;
uniform bool uThread;
uniform bool uToyota;
uniform highp sampler2D uStrands;
uniform highp sampler2D uPulse;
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

// Quadratic B-splines keep both position and slope continuous between
// adjacent control cells. One tap carries displacement XYZ and the change
// in thickness. The two sides of a section therefore move differently.
vec3 spline(float t) {
    return vec3(.5*(1.-t)*(1.-t),.5+t*(1.-t),.5*t*t);
}
vec3 slope(float t) {
    return vec3(t-1.,1.-2.*t,t);
}
mat3x4 pulseRow(ivec2 first) {
    return mat3x4(texelFetch(uPulse,first,0),
                  texelFetch(uPulse,first+ivec2(1,0),0),
                  texelFetch(uPulse,first+ivec2(2,0),0));
}
vec3 pulse(vec3 p,inout vec3 n) {
    bool hanging=aSurface.a>.5;
    vec2 position=hanging?aSkin.xy/32768.:p.xy;
    float size=float(textureSize(uPulse,0).x);
    vec2 q=(position*.5+.5)*size;
    ivec2 base=ivec2(floor(q))-1;
    // The joined letters use the second lattice, even on the spikes that
    // overlap the outer oval in the source projection.
    if(aSurface.b*255.>.5)base.y+=int(size);
    vec2 t=fract(q);
    vec3 wx=spline(t.x), wy=spline(t.y);
    mat3x4 a=pulseRow(base), b=pulseRow(base+ivec2(0,1)), c=pulseRow(base+ivec2(0,2));
    mat3x4 rows=mat3x4(a*wx,b*wx,c*wx);
    vec4 value=rows*wy;
    float z=p.z*1024.;
    if(!hanging) {
        // Transform normals by the cofactor of the full deformation
        // gradient, including shear and depth variation across the band.
        vec3 du=slope(t.x);
        vec4 dx=mat3x4(a*du,b*du,c*du)*wy;
        vec4 dy=rows*slope(t.y);
        float invPitch=size/2048.;
        vec3 x=vec3(1.,0.,0.)+vec3(dx.xy,dx.z+z*dx.w)*invPitch;
        vec3 y=vec3(0.,1.,0.)+vec3(dy.xy,dy.z+z*dy.w)*invPitch;
        vec3 h=vec3(0.,0.,1.+value.w);
        n=normalize(mat3(cross(y,h),cross(h,x),cross(x,y))*n);
        pressure=value.w;
    }
    return p+vec3(value.xy,value.z+value.w*z)/1024.;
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
    else if(uToyota && aSkin.w>0.)posed=pulse(local,normal);
    else if(!uToyota && material.b*255.>13.5 && aSkin.w>0.)posed=horse(local,normal);
    vec3 p=orient(posed);
    point=p;
    // The front is registered to the plate. Ease into perspective off-axis.
    float lens=.176*smoothstep(.0,.36,1.-cos(uPose.x)*cos(uPose.y));
    float w=1.-lens*p.z;
    gl_Position=vec4(uView.xy*p.xy+uView.zw*w,-p.z*.61*w,w);
}
