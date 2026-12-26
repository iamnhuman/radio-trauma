#version 300 es
precision highp float;
in vec2 uv;
out vec4 pixel;
uniform sampler2D uScene;
uniform float uRadius;
void main() {
    vec3 base=textureLod(uScene,uv,0.).rgb;
    vec4 halo=textureLod(uScene,uv,uRadius);
    vec4 glow=textureLod(uScene,uv,uRadius+1.6);
    vec3 light=.099*halo.rgb*sqrt(halo.a)+.154*glow.rgb*sqrt(glow.a);
    float cut=smoothstep(.015,.34,max(base.r,max(base.g,base.b)));
    vec3 c=base+light*(1.-base)*mix(2.05,.33,cut);
    pixel=vec4(c,1.);
}
