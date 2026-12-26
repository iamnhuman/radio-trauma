// Contour casting for RadioTrauma. The squared-radius solve and the surface
// nets follow the sculptor in Король IX used by Платина × 4LL X–XI.
// Here the two sides get distinct relief and a continuous curved medial sheet.
#include <algorithm>
#include <array>
#include <cassert>
#include <cmath>
#include <cstdint>
#include <cstdio>
#include <fstream>
#include <numeric>
#include <stdexcept>
#include <string>
#include <vector>

using namespace std;
using U = uint32_t;
using Tri = array<U,3>;
struct V {
    float x=0,y=0,z=0;
    V operator+(V v) const {return {x+v.x,y+v.y,z+v.z};}
    V operator-(V v) const {return {x-v.x,y-v.y,z-v.z};}
    V operator*(float a) const {return {x*a,y*a,z*a};}
    V& operator+=(V v){x+=v.x;y+=v.y;z+=v.z;return *this;}
};
float dot(V a,V b){return a.x*b.x+a.y*b.y+a.z*b.z;}
V cross(V a,V b){return {a.y*b.z-a.z*b.y,a.z*b.x-a.x*b.z,a.x*b.y-a.y*b.x};}
V unit(V a){return a*(1.f/sqrtf(max(dot(a,a),1e-30f)));}
float smooth(float x){x=clamp(x,0.f,1.f);return x*x*(3-2*x);}
struct Grid {
    int w,h;
    vector<float> a;
    Grid(int w,int h):w(w),h(h),a(w*h){}
    float at(int x,int y)const{return a[clamp(y,0,h-1)*w+clamp(x,0,w-1)];}
    float sample(float x,float y)const{
        int i=floorf(x),j=floorf(y);
        return lerp(lerp(at(i,j),at(i+1,j),x-i),lerp(at(i,j+1),at(i+1,j+1),x-i),y-j);
    }
};

// On a straight strip, laplace(u)=-2 with u=0 on the boundary gives
// u=r^2-x^2. The same equation smoothly blends all intersecting branches.
Grid radiusField(const Grid& area,int depth=0) {
    int w=area.w,h=area.h;
    Grid u(w,h);
    const float cut=.46f;
    if(min(w,h)>21){
        Grid coarse((w+1)/2,(h+1)/2);
        for(int y=0;y<coarse.h;y++)for(int x=0;x<coarse.w;x++)
            coarse.a[y*coarse.w+x]=area.sample(x*2+.5f,y*2+.5f);
        Grid seed=radiusField(coarse,depth+1);
        for(int y=1;y<h-1;y++)for(int x=1;x<w-1;x++)
            if(area.a[y*w+x]>cut)u.a[y*w+x]=4*seed.sample(x*.5f-.25f,y*.5f-.25f);
    }
    struct Stencil{int i;float inv;};
    vector<Stencil> board[2];
    for(int y=1;y<h-1;y++)for(int x=1;x<w-1;x++){
        int i=y*w+x;
        float c=area.a[i];
        if(c<=cut)continue;
        float diag=4;
        for(int j:{i-1,i+1,i-w,i+w})if(area.a[j]<=cut)
            diag+=min(12.f,(cut-area.a[j])/(c-cut));
        board[(x+y)&1].push_back({i,1/diag});
    }
    float omega=depth<3 ? 1.925f : 1.78f;
    for(int pass=0;pass<(depth<2?154:92);pass++)for(auto& color:board)
        for(auto [i,k]:color) {
            float v=(u.a[i+1]+u.a[i-1]+u.a[i-w]+u.a[i+w]+2)*k;
            u.a[i]=max(0.f, u.a[i]+omega*(v-u.a[i]));
        }
    if(depth)return u;

    // Extend the implicit surface a fraction of a pixel beyond its zero
    // crossing to keep oblique silhouettes independent of grid alignment.
    for(int i=w+1;i<w*(h-1)-1;i++)if(area.a[i]<=cut){
        float s=0,weights=0;
        for(int j:{i-1,i+1,i-w,i+w})if(area.a[j]>cut){
            float wj=area.a[j]-cut;
            s+=u.a[j];
            weights+=wj;
        }
        u.a[i]=weights>0?-max(.01f,s*(cut-area.a[i])/weights):-1.f;
    }
    return u;
}

struct Vertex{
    V p,n;
    float localZ=0, liquid=0;
};
struct Hull{
    vector<Vertex> v;
    vector<Tri> f;

    void fair(int rounds) {
        vector<V> acc(v.size());
        vector<float> norm(v.size());
        for(const auto& t:f)for(U i:t) norm[i]++;
        for(auto& w:norm)w=1.f/max(1.f,w);
        for(int pass=0;pass<rounds;pass++){
            fill(acc.begin(),acc.end(),V{});
            for(auto [a,b,c]:f) {
                acc[a]+=v[b].p;
                acc[b]+=v[c].p;
                acc[c]+=v[a].p;
            }
            for(size_t i=0;i<v.size();i++)
                v[i].p=v[i].p*.47f+acc[i]*(.53f*norm[i]);
        }
    }

    // Only active depth intervals are allocated. Front and back share a
    // single ring at z=0. Sign changes use the same node on adjacent faces.
    void shell(Grid& u,float dz) {
        int w=u.w,h=u.h;
        vector<int> level(w*h);
        for(int i=0;i<w*h;i++)
            level[i]=int(sqrtf(max(0.f,u.a[i]))/dz+.5f);
        // Avoid non-manifold four-face edges at ambiguous saddle cells.
        // Vertical slices are nested, so only XY plaquettes need attention.
        for(int pass=0;pass<64;pass++){
            int changed=0;
            for(int y=1;y<h-1;y++)for(int x=1;x<w-1;x++){
                int i=y*w+x;
                auto resolve=[&](int a,int b,int c,int d){
                    int low=max(level[c],level[d]);
                    if(min(level[a],level[b])<=low)return;
                    int j=level[a]<level[b]?a:b;
                    level[j]=low;
                    u.a[j]=powf(dz*(low+.49f),2);
                    changed++;
                };
                resolve(i,i+w+1,i+w,i+1);
                resolve(i+1,i+w,i,i+w+1);
            }
            if(!changed)break;
            assert(pass!=63);
        }

        vector<int> start(w*h,-1);
        vector<U> twin;
        const int off[4]={0,1,w,w+1};
        v.reserve(w*h);
        for(int y=1;y<h-1;y++)for(int x=1;x<w-1;x++){
            int i=y*w+x;
            int low=min({level[i],level[i+1],level[i+w],level[i+w+1]});
            int high=max({level[i],level[i+1],level[i+w],level[i+w+1]});
            if(!high)continue;
            start[i]=int(v.size())-low;
            for(int k=low;k<=high;k++){
                float z=(k-.5f)*dz;
                float a[8];
                for(int j=0;j<4;j++){
                    // The quantised interval owns samples landing exactly on
                    // a slicing plane, also when fused float operations differ.
                    int count=level[i+off[j]];
                    auto signedDistance=[&](float q,int layer){
                        float m=max(1e-5f,fabsf(u.a[i+off[j]]-q*q));
                        return count>layer?m:-m;
                    };
                    a[j]=signedDistance(z,max(0,k-1));
                    a[j+4]=signedDistance((k+.5f)*dz,k);
                }
                V p;
                int n=0;
                for(int j=0;j<8;j++)for(int b:{1,2,4}) {
                    if((j&b)||((a[j]>0)==(a[j|b]>0)))continue;
                    float q=a[j]/(a[j]-a[j|b]);
                    p+=V{float(j&1)+(b==1?q:0),float((j>>1)&1)+(b==2?q:0),
                         float(j>>2)+(b==4?q:0)};
                    n++;
                }
                if(n==0)throw runtime_error("Empty surface-net cell");
                p=p*(1.f/n);
                v.push_back({{x+p.x,y+p.y,k==0?0.f:z+dz*p.z},{}});
                twin.push_back(k);
            }
        }
        U front=v.size();
        for(U i=0;i<front;i++){
            if(!twin[i])twin[i]=i;
            else{
                twin[i]=v.size();
                auto other=v[i];
                other.p.z=-other.p.z;
                v.push_back(other);
            }
        }
        f.reserve(v.size()*2);
        auto quad=[&](U a,U b,U c,U d,bool flip){
            assert(a<front&&b<front&&c<front&&d<front);
            if(flip)swap(b,d);
            f.push_back({a,b,c});
            f.push_back({c,d,a});
            f.push_back({twin[a],twin[c],twin[b]});
            f.push_back({twin[c],twin[a],twin[d]});
        };
        for(int i=w+1;i<w*(h-1)-1;i++){
            int k=level[i];
            if(k)quad(start[i]+k,start[i-1]+k,start[i-w-1]+k,start[i-w]+k,true);
            for(int j=min(k,level[i+1]);j<max(k,level[i+1]);j++)
                quad(start[i]+j,start[i-w]+j,start[i-w]+j+1,start[i]+j+1,k<=j);
            for(int j=min(k,level[i+w]);j<max(k,level[i+w]);j++)
                quad(start[i]+j,start[i]+j+1,start[i-1]+j+1,start[i-1]+j,k<=j);
        }
    }

    void normals(int passes){
        vector<V> sum(v.size());
        for(auto [i,j,k]:f){
            V a=v[j].p-v[i].p,b=v[k].p-v[i].p;
            V n=cross(a,b);
            n=n*(1.f/sqrtf(max(1e-24f,sqrtf(dot(n,n)))));
            for(U x:{i,j,k})sum[x]+=n;
        }
        for(U i=0;i<v.size();i++)v[i].n=unit(sum[i]);
        for(int pass=0;pass<passes;pass++){
            fill(sum.begin(),sum.end(),V{});
            for(auto [i,j,k]:f){
                sum[i]+=v[j].n;
                sum[j]+=v[k].n;
                sum[k]+=v[i].n;
            }
            for(U i=0;i<v.size();i++)if(!v[i].liquid)
                v[i].n=unit(v[i].n+unit(sum[i]));
        }
        for(const auto& a:v)
            if(!(dot(a.n,a.n)>.95f && isfinite(a.p.z))) throw runtime_error("Invalid vertex");
    }

    void save(const string& path)const {
        ofstream out(path,ios::binary);
        U counts[2]={U(v.size()),U(f.size())};
        out.write((char*)counts,sizeof(counts));
        out.write((char*)v.data(),sizeof(Vertex)*v.size());
        out.write((char*)f.data(),sizeof(Tri)*f.size());
        if(!out)throw runtime_error("Mesh write failed");
    }
};

struct Header{
    int id,kind,l,t,w,h;
    float z,gain;
    int pendants;
};
static_assert(sizeof(Header)==36&&sizeof(Vertex)==32&&sizeof(Tri)==12);
float interpolate(float a,float b,float c,float d,float t){
    float x=(c-a)*.5f, y=(d-b)*.5f;
    return b+t*(x+t*(3*(c-b)-y-2*x+t*(2*(b-c)+x+y)));
}
struct Piece {
    Header info;
    Grid domain,mid,high,low;
    Hull mesh;
    vector<vector<V>> threads;
    Piece(Header spec,istream& in):info(spec),
        domain(spec.w,spec.h),mid(spec.w,spec.h),high(spec.w,spec.h),low(spec.w,spec.h){
        for(int i=0;i<spec.w*spec.h;i++){
            float val[4];
            in.read((char*)val,16);
            domain.a[i]=val[0];
            mid.a[i]=val[1]+spec.z;
            high.a[i]=val[2];
            low.a[i]=val[3];
        }
        for(int i=0;i<spec.pendants;i++){
            int n=0;
            in.read((char*)&n,4);
            auto& v=threads.emplace_back(n);
            in.read((char*)v.data(),sizeof(V)*n);
        }
        if(!in)throw runtime_error("Truncated field data");
    }

    void pendant(vector<V> knots,const Grid& radius){
        // Real swept tubes. Push the first cap into the parent even where a
        // strand diverges from the side of a thin hook.
        auto attach=[&](V& k){
            float best=1.e8f;
            int bx=0,by=0;
            for(int j=-24;j<=24;j++)for(int i=-24;i<=24;i++){
                int x=int(k.x)-info.l+i,y=int(k.y)-info.t+j;
                if(x<0||x>=info.w||y<0||y>=info.h)continue;
                float r=sqrtf(max(0.f,radius.at(x,y)));
                float gap=max(0.f,k.z*.94f-r);
                float cost=i*i+j*j+gap*gap*2+(r<1.5f?1000:0);
                if(cost<best){best=cost;bx=x;by=y;}
            }
            k.x=bx+info.l;
            k.y=by+info.t;
            return mid.at(bx,by);
        };
        float z=attach(knots[0]);
        bool loop=knots.back().z>0;
        float z2=loop?attach(knots.back()):z;
        V root=knots.front(), tip=knots.back();
        knots.insert(knots.begin(),V{root.x,root.y-root.z*.84f,0});
        if(loop)knots.push_back({tip.x,tip.y+tip.z*.71f,0});
        int segments=18;
        vector<V> curve;
        for(int j=0;j<int(knots.size())-1;j++){
            V a=knots[max(0,j-1)],b=knots[j],c=knots[j+1],d=knots[min(int(knots.size())-1,j+2)];
            int cuts=clamp(int((c.y-b.y)*.42f),6,31);
            for(int k=0;k<cuts;k++){
                float t=float(k)/cuts;
                float rad=interpolate(a.z,b.z,c.z,d.z,t);
                float y=lerp(b.y,c.y,t);
                if(j==0)rad=c.z*sqrtf(max(0.f,1-(1-t)*(1-t)));
                if(j==int(knots.size())-2)rad=b.z*sqrtf(max(0.f,1-t*t));
                curve.push_back({interpolate(a.x,b.x,c.x,d.x,t),y,max(rad,.12f)});
            }
        }
        curve.push_back(knots.back());
        U pole=mesh.v.size();
        int rows=int(curve.size());
        for(int k=0;k<rows;k++){
            V c=curve[k];
            float t=smooth((c.y-root.y)/max(1.f,tip.y-root.y));
            float center=lerp(z,z2,t)+sin(t*3.141593f)*min(4.f,.015f*(tip.y-root.y));
            bool end=k==0||k==rows-1;
            for(int j=0;j<(end?1:segments);j++){
                float a=j*(6.28318531f/segments);
                V p={c.x-1023.5f,1023.5f-c.y,center};
                if(!end)p+=V{cosf(a)*c.z,0,sinf(a)*c.z};
                mesh.v.push_back({p,{},end?0.f:sinf(a),1.f});
            }
        }
        for(int k=0;k<rows-1;k++)for(int j=0;j<segments;j++){
            U a=pole+1+max(k-1,0)*segments;
            U x=a+j,y=a+(j+1)%segments;
            if(k==0)mesh.f.push_back({pole,y,x});
            else if(k==rows-2)mesh.f.push_back({x,y,U(mesh.v.size()-1)});
            else {
                mesh.f.push_back({x,y,y+segments});
                mesh.f.push_back({x,y+segments,x+segments});
            }
        }
    }

    void sculpt() {
        bool body=info.kind>=3;
        bool letter=info.kind<=1;
        bool big=body && info.w>900;
        Grid radius=radiusField(domain);
        mesh.shell(radius,big?2.05f:(body?1.47f:1.09f));
        mesh.fair(big?9:(letter?11:7));
        for(auto& v:mesh.v){
            float u=v.p.x,t=v.p.y,s=v.p.z*info.gain;
            if(info.kind==2)s*=1.f/sqrtf(1.f+s*s/1550.f);
            float x=u+info.l,y=t+info.t;
            // Smooth attenuation keeps the equator continuous and prevents
            // tonal detail on a 1-2px spike from turning it inside out.
            float room=big?38.f:(body?18.f:10.f);
            float relief=(s>0?high:low).sample(u,t);
            float weight=s*s/(s*s+room*room);
            float sculpted=s+copysignf(1,s)*clamp(relief*weight,-.48f*fabsf(s),.52f*fabsf(s));
            float z=mid.sample(u,t)+sculpted;
            v.localZ=s/sqrtf(s*s+room*room);
            // Curved surfaces in profile. Continuous small folds cross the
            // medial seam, mostly perpendicular to the filament direction.
            if(body){
                float q=(big?1.8f:1.f)*expf(-s*s/(big?14500.f:2700.f));
                float wave=sinf(s*.092f+.014f*y+.025f*x);
                x+=q*(.85f*wave+.47f*cosf(.214f*s+.089f*y));
                y+=q*(.76f*sinf(.054f*x+.071f*s)+.33f*wave*cosf(.137f*x-.125f*s));
            }
            v.p={x-1023.5f,1023.5f-y,z};
        }
        for(auto& path:threads)pendant(path,radius);
        mesh.normals(letter?4:2);
    }
};

int main(){
    ifstream input(".work/fields.bin",ios::binary);
    if(!input)return 1;
    Header spec;
    while(input.read((char*)&spec,sizeof(spec))){
        Piece piece(spec,input);
        piece.sculpt();
        piece.mesh.save(".work/cast-"+to_string(spec.id)+".bin");
        printf("%2d   %8zu vertices    %9zu faces\n",spec.id,piece.mesh.v.size(),piece.mesh.f.size());
        fflush(stdout);
    }
}
