// Integrate visibility over a Fibonacci sphere. This gives the browser stage
// shadows at the intersections of the stems without an expensive SSAO pass.
#include <algorithm>
#include <array>
#include <cmath>
#include <cstdint>
#include <fstream>
#include <iostream>
#include <string>
#include <thread>
#include <vector>

using namespace std;
using U=uint32_t;
using Face=array<U,3>;
struct V {
    float x,y,z;
    V operator+(V b)const{return {x+b.x,y+b.y,z+b.z};}
    V operator-(V b)const{return {x-b.x,y-b.y,z-b.z};}
    V operator*(float k)const{return {x*k,y*k,z*k};}
};
float dot(V a,V b){return a.x*b.x+a.y*b.y+a.z*b.z;}
V cross(V a,V b){return {a.y*b.z-a.z*b.y,a.z*b.x-a.x*b.z,a.x*b.y-a.y*b.x};}
struct Vertex{V p,n;float layer,drop;};

constexpr int side=2048, rayCount=112, workers=5;
constexpr float scale=side/2530.f;
vector<Vertex> points;
vector<Face> faces;
vector<float> ao[workers];
void worker(int lane) {
    vector<float> depth(side*side);
    vector<V> projected(points.size());
    ao[lane].assign(points.size(),0);
    for(int ray=lane;ray<rayCount;ray+=workers){
        float beta=(ray+.5f)*2.39996323f;
        float z=1.f-(ray+.5f)*2.f/rayCount;
        float r=sqrtf(1-z*z);
        V u={-sinf(beta),cosf(beta),0},w={r*cosf(beta),r*sinf(beta),z};
        V v=cross(w,u);
        auto project=[&](V p){
            return V{dot(p,u)*scale+side*.5f,dot(p,v)*scale+side*.5f,dot(p,w)};
        };
        for(U i=0;i<points.size();i++) projected[i]=project(points[i].p);
        fill(depth.begin(),depth.end(),-3000.f);
        for(auto [a,b,c]:faces){
            V p=projected[a],q=projected[b],t=projected[c];
            V e=q-p,h=t-p;
            float det=e.x*h.y-e.y*h.x;
            if(det<1e-7f)continue;
            int x0=max(0,int(ceilf(min({p.x,q.x,t.x}))));
            int x1=min(side-1,int(max({p.x,q.x,t.x})));
            int y0=max(0,int(ceilf(min({p.y,q.y,t.y}))));
            int y1=min(side-1,int(max({p.y,q.y,t.y})));
            float inv=1.f/det;
            for(int y=y0;y<=y1;y++)for(int x=x0;x<=x1;x++){
                float s=(x-p.x)*h.y-(y-p.y)*h.x;
                float j=e.x*(y-p.y)-e.y*(x-p.x);
                if(s<0||j<0||s+j>det)continue;
                float& dst=depth[y*side+x];
                dst=max(dst,p.z+(s*e.z+j*h.z)*inv);
            }
        }
        for(U i=0;i<points.size();i++){
            const auto& a=points[i];
            float lambert=dot(a.n,w);
            if(lambert<=.03f)continue;
            V p=project(a.p+a.n*1.62f);
            int x=int(p.x+.5f),y=int(p.y+.5f);
            if(x<0||x>=side||y<0||y>=side)continue;
            float gap=depth[y*side+x]-p.z;
            if(gap>1.4f)ao[lane][i]+=lambert/(1.f+gap*gap*.000012f);
        }
    }
}

int main(int argc,char**argv) {
    if(argc<2||argc>3)return 1;
    string prefix=".work/"+string(argv[1]);
    int count=argc==3?stoi(argv[2]):25;
    for(int part=0;part<count;part++){
        ifstream file(prefix+"-"+to_string(part)+".bin",ios::binary);
        U n=0,t=0,base=points.size(),start=faces.size();
        file.read((char*)&n,4);
        file.read((char*)&t,4);
        points.resize(base+n);
        faces.resize(start+t);
        file.read((char*)&points[base],sizeof(Vertex)*n);
        file.read((char*)&faces[start],sizeof(Face)*t);
        if(!file)return 2;
        for(U q=start;q<faces.size();q++)for(U& j:faces[q])j+=base;
    }
    array<thread,workers> pool;
    for(int i=0;i<workers;i++)pool[i]=thread(worker,i);
    for(auto& t:pool)t.join();
    vector<float> result(points.size(),1);
    for(auto& part:ao)for(U i=0;i<points.size();i++)result[i]-=part[i]*4.f/rayCount;
    vector<float> weights(result.size()),smooth(result.size());
    for(auto& t:faces)for(U j:t)weights[j]+=1;
    for(int pass=0;pass<3;pass++) {
        fill(smooth.begin(),smooth.end(),0);
        for(auto [a,b,c]:faces){
            smooth[a]+=result[b];
            smooth[b]+=result[c];
            smooth[c]+=result[a];
        }
        for(U i=0;i<points.size();i++)result[i]=.5f*result[i]+.5f*smooth[i]/max(weights[i],1.f);
    }
    for(auto& k:result)k=clamp(k,.05f,1.f);
    ofstream out(prefix+"-ao.bin",ios::binary);
    out.write((char*)result.data(),result.size()*sizeof(float));
    cout<<prefix<<"  "<<points.size()<<" vertices, "<<faces.size()<<" faces"<<endl;
    return out?0:1;
}
