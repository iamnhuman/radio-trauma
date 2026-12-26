#version 300 es
precision highp float;

layout(location=0) in vec3 aPosition;
layout(location=1) in vec3 aNormal;
layout(location=2) in vec4 aSurface;
layout(location=3) in vec3 aCentre;
layout(location=4) in vec4 aProfile;
layout(location=5) in vec3 aAxis;
uniform bool uDrops;
uniform vec4 uPose;       // yaw, pitch, lamp travel, chrome
uniform vec4 uView;       // projected half extents, pan
out vec3 local;
out vec3 normal;
out vec4 material;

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
void main() {
    if(uDrops) liquid();
    else {
        local=aPosition/32768.;
        normal=aNormal;
        material=aSurface;
    }
    vec3 p=orient(local);
    // The front is registered to the plate. Ease into perspective off-axis.
    float lens=.176*smoothstep(.0,.36,1.-cos(uPose.x)*cos(uPose.y));
    float w=1.-lens*p.z;
    gl_Position=vec4(uView.xy*p.xy+uView.zw*w,-p.z*.61*w,w);
}
