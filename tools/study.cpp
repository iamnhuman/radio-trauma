// Non-interactive render of the mesh, using a native offline CGL context.
// No window, user browser or DOM. Used to fit the two materials to the cast.
#define GL_SILENCE_DEPRECATION
#include <OpenGL/OpenGL.h>
#include <OpenGL/gl3.h>
#include <algorithm>
#include <array>
#include <cmath>
#include <iostream>
#include <fstream>
#include <string>
#include <vector>
#include <stdexcept>
#include <cstdio>
#include <cstdlib>
#include <memory>
using namespace std;
using Byte=unsigned char;
vector<Byte> readFile(string path){
    ifstream f(path,ios::binary|ios::ate);
    if(!f)throw runtime_error(path);
    vector<Byte> raw(size_t(f.tellg()));
    f.seekg(0);
    f.read((char*)raw.data(),raw.size());
    return raw;
}
void context(){
    CGLPixelFormatAttribute attr[]={kCGLPFAOpenGLProfile,CGLPixelFormatAttribute(kCGLOGLPVersion_3_2_Core),
                                  kCGLPFAAllowOfflineRenderers,CGLPixelFormatAttribute(0)};
    CGLPixelFormatObj fmt=nullptr;
    GLint n=0;
    if(CGLChoosePixelFormat(attr,&fmt,&n)!=kCGLNoError||!n)throw runtime_error("No OpenGL renderer");
    CGLContextObj ctx=nullptr;
    if(CGLCreateContext(fmt,nullptr,&ctx)!=kCGLNoError)throw runtime_error("No CGL context");
    CGLDestroyPixelFormat(fmt);
    CGLSetCurrentContext(ctx);
    cerr<<glGetString(GL_RENDERER)<<endl;
}
GLuint shader(string path,GLenum type) {
    auto raw=readFile("src/"+path);
    string code(raw.begin(),raw.end());
    code.replace(0,code.find("precision highp float;")+22,"#version 410 core\n");
    const char* src=code.c_str();
    GLuint s=glCreateShader(type);
    glShaderSource(s,1,&src,nullptr);
    glCompileShader(s);
    GLint ok=0;
    glGetShaderiv(s,GL_COMPILE_STATUS,&ok);
    if(!ok){
        char buf[4096];glGetShaderInfoLog(s,4096,nullptr,buf);
        throw runtime_error(path+" "+string(buf));
    }
    return s;
}
GLuint program(string name) {
    GLuint p=glCreateProgram();
    glAttachShader(p,shader(name+".vert",GL_VERTEX_SHADER));
    glAttachShader(p,shader(name+".frag",GL_FRAGMENT_SHADER));
    glLinkProgram(p);
    GLint ok=0;
    glGetProgramiv(p,GL_LINK_STATUS,&ok);
    if(!ok){
        char buf[4096];glGetProgramInfoLog(p,4096,nullptr,buf);
        throw runtime_error(name+" "+string(buf));
    }
    return p;
}
GLuint texture(GLuint unit,int w,int h,const Byte* image=nullptr) {
    GLuint t;
    glActiveTexture(GL_TEXTURE0+unit);
    glGenTextures(1,&t);
    glBindTexture(GL_TEXTURE_2D,t);
    glTexParameteri(GL_TEXTURE_2D,GL_TEXTURE_MIN_FILTER,GL_LINEAR_MIPMAP_LINEAR);
    glTexParameteri(GL_TEXTURE_2D,GL_TEXTURE_MAG_FILTER,GL_LINEAR);
    glTexParameteri(GL_TEXTURE_2D,GL_TEXTURE_WRAP_S,GL_CLAMP_TO_EDGE);
    glTexParameteri(GL_TEXTURE_2D,GL_TEXTURE_WRAP_T,GL_CLAMP_TO_EDGE);
    glTexImage2D(GL_TEXTURE_2D,0,GL_RGBA8,w,h,0,image?GL_RGB:GL_RGBA,GL_UNSIGNED_BYTE,image);
    if(image)glGenerateMipmap(GL_TEXTURE_2D);
    return t;
}
GLuint target(int w,int h,GLuint tx,bool depth){
    GLuint f;
    glGenFramebuffers(1,&f);
    glBindFramebuffer(GL_FRAMEBUFFER,f);
    glFramebufferTexture2D(GL_FRAMEBUFFER,GL_COLOR_ATTACHMENT0,GL_TEXTURE_2D,tx,0);
    if(depth){
        GLuint d;
        glGenRenderbuffers(1,&d);
        glBindRenderbuffer(GL_RENDERBUFFER,d);
        glRenderbufferStorage(GL_RENDERBUFFER,GL_DEPTH_COMPONENT24,w,h);
        glFramebufferRenderbuffer(GL_FRAMEBUFFER,GL_DEPTH_ATTACHMENT,GL_RENDERBUFFER,d);
    }
    if(glCheckFramebufferStatus(GL_FRAMEBUFFER)!=GL_FRAMEBUFFER_COMPLETE)throw runtime_error("Framebuffer");
    return f;
}
// A small typed stream prepared by motion.mjs. Each stain references the
// same original triangle indices as the interactive renderer.
struct Motion {
    struct Patch { uint32_t offset,count,n; array<float,96> path; };
    ifstream input;
    vector<Patch> patches;
    GLuint ball,thread,instances,anchors,pins,coverage,profiles,nBall,nThread,frames,columns,rows;
    vector<float> rings,offsets,letters;
    float pulseGain=1.f;
    bool withHorse;
    GLuint geometry(const vector<float>& pos,const vector<uint16_t>& tri,GLuint& pinBuffer){
        GLuint vao,buffers[2];
        glGenVertexArrays(1,&vao);
        glBindVertexArray(vao);
        glGenBuffers(2,buffers);
        glBindBuffer(GL_ARRAY_BUFFER,buffers[0]);
        glBufferData(GL_ARRAY_BUFFER,pos.size()*4,pos.data(),GL_STATIC_DRAW);
        glVertexAttribPointer(0,3,GL_FLOAT,GL_FALSE,0,0);
        glEnableVertexAttribArray(0);
        glBindBuffer(GL_ELEMENT_ARRAY_BUFFER,buffers[1]);
        glBufferData(GL_ELEMENT_ARRAY_BUFFER,tri.size()*2,tri.data(),GL_STATIC_DRAW);
        glGenBuffers(1,&pinBuffer);
        glBindBuffer(GL_ARRAY_BUFFER,pinBuffer);
        glBufferData(GL_ARRAY_BUFFER,16*256,nullptr,GL_DYNAMIC_DRAW);
        glVertexAttribPointer(6,4,GL_FLOAT,GL_FALSE,0,0);
        glEnableVertexAttribArray(6);glVertexAttribDivisor(6,1);
        return vao;
    }
    template<class T>void read(T* values,size_t count){
        if(!input.read((char*)values,count*sizeof(T)))throw runtime_error("Motion stream");
    }
    uint32_t value(){uint32_t v;read(&v,1);return v;}
    Motion(string path,bool toyota):input(path,ios::binary),withHorse(!toyota){
        vector<float> p(value());
        vector<uint16_t> tri(value());
        vector<uint32_t> faces(value());
        patches.resize(value());frames=value();
        vector<float> stalk(value());
        vector<uint16_t> stemFaces(value());
        columns=value();rows=value();
        const auto vectors=value();
        if(vectors!=(withHorse?22:12))throw runtime_error("Invalid muscle data");
        letters.resize(vectors*4);
        offsets.resize(rows*4);
        rings.resize(rows*columns*4);
        read(p.data(),p.size());read(tri.data(),tri.size());
        read(stalk.data(),stalk.size());read(stemFaces.data(),stemFaces.size());
        read(faces.data(),faces.size());
        nBall=tri.size();nThread=stemFaces.size();
        for(Patch& patch:patches){
            patch.offset=value();patch.count=value();patch.n=value();
            if(patch.n>24)throw runtime_error("Invalid path");
            read(patch.path.data(),patch.n*4);
        }
        glGenBuffers(1,&coverage);
        glBindBuffer(GL_ELEMENT_ARRAY_BUFFER,coverage);
        glBufferData(GL_ELEMENT_ARRAY_BUFFER,faces.size()*4,faces.data(),GL_STATIC_DRAW);
        thread=geometry(stalk,stemFaces,pins);
        glGenTextures(1,&profiles);
        glActiveTexture(GL_TEXTURE6);
        glBindTexture(GL_TEXTURE_2D,profiles);
        glTexParameteri(GL_TEXTURE_2D,GL_TEXTURE_MIN_FILTER,GL_NEAREST);
        glTexParameteri(GL_TEXTURE_2D,GL_TEXTURE_MAG_FILTER,GL_NEAREST);
        glTexImage2D(GL_TEXTURE_2D,0,GL_RGBA32F,columns,rows,0,GL_RGBA,GL_FLOAT,nullptr);
        ball=geometry(p,tri,anchors);
        glGenBuffers(1,&instances);
        glBindBuffer(GL_ARRAY_BUFFER,instances);
        glBufferData(GL_ARRAY_BUFFER,40*256,nullptr,GL_DYNAMIC_DRAW);
        glVertexAttribPointer(3,3,GL_FLOAT,GL_FALSE,40,0);
        glVertexAttribPointer(4,4,GL_FLOAT,GL_FALSE,40,(void*)12);
        glVertexAttribPointer(5,3,GL_FLOAT,GL_FALSE,40,(void*)28);
        for(int i=3;i<=5;i++){glEnableVertexAttribArray(i);glVertexAttribDivisor(i,1);}
    }
    void pose(GLuint model,float chrome) {
        read(letters.data(),letters.size());
        glUniform4fv(glGetUniformLocation(model,"uLetter[0]"),letters.size()/4,letters.data());
        if(!withHorse) {
            float weights[3];read(weights,3);
            pulseGain=1.f-chrome;
            for(auto& v:weights)v*=pulseGain;
            glUniform3fv(glGetUniformLocation(model,"uHeart"),1,weights);
            return;
        }
        float v[42*4];read(v,42*4);
        glUniform4fv(glGetUniformLocation(model,"uHorse[0]"),42,v);
    }
    void draw(GLuint model) {
        glBindBuffer(GL_ELEMENT_ARRAY_BUFFER,coverage);
        glDepthFunc(GL_EQUAL);
        glDepthMask(false);
        glEnable(GL_BLEND);
        glBlendFuncSeparate(GL_SRC_ALPHA,GL_ONE_MINUS_SRC_ALPHA,GL_ZERO,GL_ONE_MINUS_SRC_ALPHA);
        for(const auto& patch:patches){
            float ink[4];read(ink,4);
            if(ink[0]<.05f)continue;
            glUniform4fv(glGetUniformLocation(model,"uInk"),1,ink);
            glUniform4fv(glGetUniformLocation(model,"uPath[0]"),patch.n,patch.path.data());
            glUniform1i(glGetUniformLocation(model,"uSamples"),patch.n);
            glDrawElements(GL_TRIANGLES,patch.count,GL_UNSIGNED_INT,(void*)size_t(patch.offset));
        }
        glUniform1i(glGetUniformLocation(model,"uSamples"),0);
        glDisable(GL_BLEND);glDepthMask(true);glDepthFunc(GL_LESS);
        glUniform1i(glGetUniformLocation(model,"uDrops"),1);
        unsigned count=value();
        if(count>256)throw runtime_error("Instance count");
        read(rings.data(),rings.size());
        read(offsets.data(),offsets.size());
        if(!withHorse)for(auto& v:offsets)v*=pulseGain;
        glBindBuffer(GL_ARRAY_BUFFER,pins);
        glBufferSubData(GL_ARRAY_BUFFER,0,16*rows,offsets.data());
        glActiveTexture(GL_TEXTURE6);
        glBindTexture(GL_TEXTURE_2D,profiles);
        glTexSubImage2D(GL_TEXTURE_2D,0,0,0,columns,rows,GL_RGBA,GL_FLOAT,rings.data());
        glUniform1i(glGetUniformLocation(model,"uThread"),1);
        glBindVertexArray(thread);
        glDrawElementsInstanced(GL_TRIANGLES,nThread,GL_UNSIGNED_SHORT,0,rows);
        glUniform1i(glGetUniformLocation(model,"uThread"),0);
        glBindVertexArray(ball);
        glBindBuffer(GL_ARRAY_BUFFER,instances);
        array<float,2560> data;
        read(data.data(),10*count);
        glBufferSubData(GL_ARRAY_BUFFER,0,40*count,data.data());
        glBindBuffer(GL_ARRAY_BUFFER,anchors);
        read(data.data(),4*count);
        if(!withHorse)for(unsigned i=0;i<4*count;i++)data[i]*=pulseGain;
        glBufferSubData(GL_ARRAY_BUFFER,0,16*count,data.data());
        glDrawElementsInstanced(GL_TRIANGLES,nBall,GL_UNSIGNED_SHORT,0,count);
    }
};
int main(int argc,char**argv){
    if(argc<5){cerr<<"study yaw pitch chrome size [zoom dx dy tier output [static]]\n";return 1;}
    context();
    GLuint model=program("sculpture"),film=program("film");
    // Older render commands have an extra numeric argument before the
    // mesh name. Accept it without changing the fixed studio setup.
    int meshArg=8;
    if(argc>meshArg){
        char* end=nullptr;
        strtof(argv[meshArg],&end);
        if(end!=argv[meshArg] && !*end)++meshArg;
    }
    string tier=argc>meshArg?argv[meshArg]:"fine";
    string outputPath=argc>meshArg+1?argv[meshArg+1]:".work/study.rgba";
    auto raw=readFile(".work/"+tier+".raw");
    auto head=(const uint32_t*)raw.data();
    GLuint vao,buffers[2];
    glGenVertexArrays(1,&vao);
    glBindVertexArray(vao);
    glGenBuffers(2,buffers);
    glBindBuffer(GL_ARRAY_BUFFER,buffers[0]);
    glBufferData(GL_ARRAY_BUFFER,head[1]*16,raw.data()+20,GL_STATIC_DRAW);
    glVertexAttribPointer(0,3,GL_SHORT,0,16,(void*)0);
    glVertexAttribPointer(1,3,GL_SHORT,1,16,(void*)6);
    glVertexAttribPointer(2,4,GL_UNSIGNED_BYTE,1,16,(void*)12);
    for(int i=0;i<3;i++)glEnableVertexAttribArray(i);
    // An unbound vec4 defaults to (0,0,0,1), which is a nonzero skin
    // weight. Keep static reference and preview draws exactly at rest.
    for(int i=7;i<=13;i++)glVertexAttrib4f(i,0,0,0,0);
    glBindBuffer(GL_ELEMENT_ARRAY_BUFFER,buffers[1]);
    glBufferData(GL_ELEMENT_ARRAY_BUFFER,head[2]*4,raw.data()+20+head[1]*16,GL_STATIC_DRAW);
    string resolution=argv[4];
    auto split=resolution.find('x');
    int w=stoi(resolution),h=split==string::npos?w:stoi(resolution.substr(split+1));
    if(w<=0 || h<=0 || w>8192 || h>8192)throw runtime_error("Invalid dimensions");
    float zoom=argc>5?stof(argv[5]):1;
    float panX=argc>6?stof(argv[6]):0, panY=argc>7?stof(argv[7]):0;
    const bool toyota=tier.starts_with("toyota-");
    const bool prepared=toyota||tier.starts_with("main-");
    const string base=prepared?".work/"+tier+"-":".work/";
    for(int i=0;i<2;i++) {
        const string path=base+(i?"finish.rgb":"plate.rgb");
        const auto bytes=readFile(path);
        if(bytes.size()!=2048*2048*3)throw runtime_error("Expected 2048 x 2048 RGB: "+path);
        texture(i,2048,2048,bytes.data());
    }
    GLuint scene=texture(2,w,h);
    GLuint cast=target(w,h,scene,true);
    GLuint result=target(w,h,texture(3,w,h),false);
    glBindFramebuffer(GL_FRAMEBUFFER,cast);
    glViewport(0,0,w,h);
    glClearColor(3.f/255,3.f/255,4.f/255,0);
    glClear(GL_COLOR_BUFFER_BIT | GL_DEPTH_BUFFER_BIT);
    glEnable(GL_CULL_FACE);
    glEnable(GL_DEPTH_TEST);
    glUseProgram(model);
    glUniform3f(glGetUniformLocation(model,"uPose"),stof(argv[1])*.0174532925f,stof(argv[2])*.0174532925f,stof(argv[3]));
    glUniform4f(glGetUniformLocation(model,"uView"),zoom,zoom*w/h,panX,panY*w/h);
    glUniform1i(glGetUniformLocation(model,"uPlate"),0);
    glUniform1i(glGetUniformLocation(model,"uFinish"),1);
    glUniform1i(glGetUniformLocation(model,"uToyota"),toyota);
    unique_ptr<Motion> motion;
    bool fixed=argc>meshArg+2 && string(argv[meshArg+2])=="static";
    if(!fixed && prepared) {
        const size_t at=20+head[1]*16+head[2]*4;
        const size_t morph=toyota?0:4*head[1];
        if(head[4]!=morph+36*head[1] || at+head[4]!=raw.size())throw runtime_error("Missing skin");
        GLuint skin;glGenBuffers(1,&skin);glBindBuffer(GL_ARRAY_BUFFER,skin);
        glBufferData(GL_ARRAY_BUFFER,head[4],raw.data()+at,GL_STATIC_DRAW);
        if(!toyota){
            glVertexAttribPointer(7,4,GL_UNSIGNED_BYTE,GL_FALSE,0,0);
            glEnableVertexAttribArray(7);
        }
        for(int i=0;i<3;i++) {
            glVertexAttribPointer(8+2*i,4,GL_SHORT,GL_FALSE,36,(void*)(morph+12*i));
            glVertexAttribPointer(9+2*i,4,GL_BYTE,GL_TRUE,36,(void*)(morph+12*i+8));
            glEnableVertexAttribArray(8+2*i);
            glEnableVertexAttribArray(9+2*i);
        }
        motion=make_unique<Motion>(".work/"+tier+".motion",toyota);
        glUniform1i(glGetUniformLocation(model,"uStrands"),6);
    }
    auto draw=[&](){
        glBindFramebuffer(GL_FRAMEBUFFER,cast);
        glClear(GL_COLOR_BUFFER_BIT | GL_DEPTH_BUFFER_BIT);
        glEnable(GL_CULL_FACE);glEnable(GL_DEPTH_TEST);
        glUseProgram(model);
        glBindVertexArray(vao);
        glBindBuffer(GL_ELEMENT_ARRAY_BUFFER,buffers[1]);
        glUniform1i(glGetUniformLocation(model,"uDrops"),0);
        if(motion)motion->pose(model,stof(argv[3]));
        glDrawElements(GL_TRIANGLES,head[motion?3:2],GL_UNSIGNED_INT,nullptr);
        if(motion)motion->draw(model);
        glBindFramebuffer(GL_FRAMEBUFFER,result);
        glActiveTexture(GL_TEXTURE2);glGenerateMipmap(GL_TEXTURE_2D);
        glDisable(GL_CULL_FACE);glDisable(GL_DEPTH_TEST);
        glUseProgram(film);
        glUniform1i(glGetUniformLocation(film,"uScene"),2);
        glUniform1f(glGetUniformLocation(film,"uRadius"),max(2.f,log2f(min(w,h)*.010f)));
        glDrawArrays(GL_TRIANGLES,0,3);
    };
    if(motion && motion->frames>1) {
        if(w%2 || h%2 || outputPath!="-")
            throw runtime_error("Use even dimensions and '-' output for a sequence");
        GLuint output=target(w/2,h/2,texture(5,w/2,h/2),false);
        vector<Byte> pixels(w*h);
        for(unsigned i=0;i<motion->frames;i++) {
            draw();
            glBindFramebuffer(GL_READ_FRAMEBUFFER,result);
            glBindFramebuffer(GL_DRAW_FRAMEBUFFER,output);
            glBlitFramebuffer(0,0,w,h,0,0,w/2,h/2,GL_COLOR_BUFFER_BIT,GL_LINEAR);
            glBindFramebuffer(GL_READ_FRAMEBUFFER,output);
            glReadPixels(0,0,w/2,h/2,GL_RGBA,GL_UNSIGNED_BYTE,pixels.data());
            if(auto err=glGetError()){cerr<<"GL error "<<err<<endl;return 2;}
            if(fwrite(pixels.data(),1,pixels.size(),stdout)!=pixels.size())return 3;
            if(i%30==0 || i+1==motion->frames)cerr<<i+1<<"/"<<motion->frames<<endl;
        }
        return fflush(stdout)?3:0;
    }
    draw();
    vector<Byte> data(w*h*4);
    glReadPixels(0,0,w,h,GL_RGBA,GL_UNSIGNED_BYTE,data.data());
    if(auto err=glGetError()){cerr<<"GL error "<<err<<endl;return 2;}
    ofstream out(outputPath,ios::binary);
    for(int y=h-1;y>=0;y--)out.write((char*)data.data()+4*w*y,4*w);
    return out?0:3;
}
