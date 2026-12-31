// 美肌エンジン。補正は「差分マップ」として低い解像度で計算し、
// 元の写真の画素に足し引きする。だから書き出しても元の解像度と細部が残る。
const VS = `#version 300 es
in vec2 p; out vec2 v; void main(){ v=p*.5+.5; gl_Position=vec4(p,0.,1.); }`;

const BLUR = `#version 300 es
precision highp float; in vec2 v; out vec4 o; uniform sampler2D t; uniform vec2 d;
void main(){ vec4 s=vec4(0.); float n=0.;
  for(int i=-6;i<=6;i++){ float x=float(i)/3.; float w=exp(-.5*x*x); s+=texture(t,v+d*float(i)/6.)*w; n+=w; }
  o=s/n; }`;

const BILATERAL = `#version 300 es
precision highp float; in vec2 v; out vec4 o; uniform sampler2D t; uniform vec2 d;
void main(){ vec3 c=texture(t,v).rgb; vec3 s=vec3(0.); float n=0.;
  for(int i=-12;i<=12;i++){ float x=float(i)/12.; vec3 a=texture(t,v+d*x).rgb; vec3 e=a-c;
    float w=exp(-2.*x*x-dot(e,e)/(2.*.0225)); s+=a*w; n+=w; }
  o=vec4(s/n,1.); }`;

// 人物マスクを写真の輪郭に沿わせる
const JOINT = `#version 300 es
precision highp float; in vec2 v; out vec4 o; uniform sampler2D t,g; uniform vec2 d;
void main(){ vec3 c=texture(g,v).rgb; float s=0.,n=0.;
  for(int i=-10;i<=10;i++){ float x=float(i)/10.; vec3 e=texture(g,v+d*x).rgb-c; float w=exp(-2.*x*x-dot(e,e)/(2.*.0064)); s+=texture(t,v+d*x).r*w; n+=w; }
  o=vec4(vec3(s/n),1.); }`;

// 背景だけを集めて丸くぼかす。人物の色は混ぜない。a に背景の割合を入れる
const BOKEH = `#version 300 es
precision highp float; in vec2 v; out vec4 o; uniform sampler2D t,g; uniform vec2 d;
void main(){ vec3 s=vec3(0.); float n=0.;
  for(int i=0;i<72;i++){ float k=float(i),r=sqrt((k+.5)/72.),a=k*2.39996; vec2 q=v+vec2(cos(a),sin(a))*r*d; vec3 c=texture(t,q).rgb;
    float w=(pow(1.-texture(g,q).r,3.)+.0005)*(1.+5.*pow(dot(c,vec3(.299,.587,.114)),6.)); s+=c*w; n+=w; }
  o=vec4(s/n,smoothstep(.35,.75,1.-texture(g,v).r)); }`;

const MAXW = 60, MAXE = 12, MAXF = 6;
const FINAL = `#version 300 es
precision highp float; in vec2 v; out vec4 o;
uniform sampler2D src,small,base,m1,m2,wide,m3,bok,pm;
uniform vec4 region;      // 出力する範囲 (画像px: x,y,w,h)
uniform vec4 srcRect;     // srcテクスチャが持つ範囲 (画像px)
uniform vec2 img; uniform float flip, original;
uniform vec3 lens; uniform vec2 focus; // レンズ補正, 遠近感補正, 余白を消す拡大率 / 遠近感の中心
uniform int nw,ne,nf;
uniform vec4 wp[${MAXW}]; uniform vec2 wm[${MAXW}]; uniform vec4 we[${MAXE}];
uniform int nh; uniform vec4 hc[${MAXF}],hx[${MAXF}]; uniform vec3 hl[${MAXF}]; uniform float hedge,person; // 小顔: 中心と半径 / 顔の縦軸と強さ / 写真の端で弱める幅
uniform vec4 faces[${MAXF}]; uniform vec3 tone[${MAXF}];
uniform float smooth_,keep,white,even_,under,eye,lip,cheek,expo,contrast,sat,warm,shadow,high,tint,sharp,glow,pore,gloss,teeth,bg;
uniform vec3 lipC,cheekC;
uniform vec4 fgain; uniform vec4 fmix; uniform float famt; // 中間の色味rgb+明るさの持ち上げ / 彩度,コントラスト,黄ばみ取り,黒の淡さ
const vec3 Y=vec3(.299,.587,.114);
float lum(vec3 c){return dot(c,Y);}
vec2 chroma(vec3 c){float y=lum(c);return vec2(c.r-y,c.b-y);}
// Catmull-Rom 補間。ゆがみ補正や輪郭の補正で画素をずらしても、ぼけを抑える
vec3 cubic(vec2 q){
  vec2 n=vec2(textureSize(src,0)), a=q*n-.5, i=floor(a), f=a-i;
  vec2 w0=f*(-.5+f*(1.-.5*f)), w1=1.+f*f*(-2.5+1.5*f), w2=f*(.5+f*(2.-1.5*f)), w3=f*f*(-.5+.5*f), w12=w1+w2;
  vec2 p0=(i-.5)/n, p1=(i+.5+w2/w12)/n, p3=(i+2.5)/n; vec3 r=vec3(0.);
  r+=texture(src,vec2(p0.x,p0.y)).rgb*w0.x*w0.y+texture(src,vec2(p1.x,p0.y)).rgb*w12.x*w0.y+texture(src,vec2(p3.x,p0.y)).rgb*w3.x*w0.y;
  r+=texture(src,vec2(p0.x,p1.y)).rgb*w0.x*w12.y+texture(src,vec2(p1.x,p1.y)).rgb*w12.x*w12.y+texture(src,vec2(p3.x,p1.y)).rgb*w3.x*w12.y;
  r+=texture(src,vec2(p0.x,p3.y)).rgb*w0.x*w3.y+texture(src,vec2(p1.x,p3.y)).rgb*w12.x*w3.y+texture(src,vec2(p3.x,p3.y)).rgb*w3.x*w3.y;
  return clamp(r,0.,1.);
}
float headR(int i,vec2 p){ vec2 e=p-hc[i].xy,a=hx[i].xy; return length(vec2(e.x*a.y-e.y*a.x,dot(e,a))/hc[i].zw); }
// 顔全体を中心へ向けて縮める。まわりの髪や首へはなだらかにつなぎ、となりの人の顔は動かさない
vec2 head(vec2 p){
  vec2 s=vec2(0.);
  for(int i=0;i<nh;i++){ if(hx[i].z<=0.) continue; float r=headR(i,p); if(r>=2.4) continue;
    float w=mix(.55,1.,smoothstep(0.,1.,r))*(1.-smoothstep(1.2,2.4,r));
    for(int j=0;j<nh;j++) if(j!=i) w*=smoothstep(.8,1.6,headR(j,p));
    vec2 e=p-hc[i].xy; s+=e*hx[i].z*w; }
  vec2 d=mix(p,img-p,step(0.,s)); return p+s*clamp(d/hedge,0.,1.);
}
float who(vec2 p){ float r=max(img.x,img.y)*.003,m=texture(pm,p/img).r*2.; for(int i=0;i<6;i++){ float a=float(i)*1.0472; m+=texture(pm,(p+vec2(cos(a),sin(a))*r)/img).r; } return m/8.; } // 境目のぎざぎざをならした人物らしさ
// 近さ補正。顔の縦の長さだけを縮める。頭のてっぺんは動かさず、あごから下は首でなだらかに戻す
vec2 longer(vec2 p){
  vec2 s=vec2(0.);
  for(int i=0;i<nh;i++){ if(hl[i].y<=0.) continue; vec2 e=p-hc[i].xy,a=hx[i].xy; float t=dot(e,a)/hc[i].w,x=abs(e.x*a.y-e.y*a.x)/hc[i].z; if(t>2.6||x>2.2||t<-2.2) continue;
    float d=mix(-hl[i].x,hl[i].y,clamp(t*.5+.5,0.,1.));
    d*=d<0.?1.-smoothstep(1./(1.+hl[i].z),1.,length(vec2(x/1.2,t/(1.+hl[i].z)))):(1.-smoothstep(1.,2.2,t))*(1.-(person>.5?mix(smoothstep(1.2,2.2,x),smoothstep(.65,1.3,x),smoothstep(.7,1.2,t)):smoothstep(1.05,1.7,x))); // 肩は動かさない
    for(int j=0;j<nh;j++) if(j!=i) d*=smoothstep(.8,1.6,headR(j,p));
    s+=a*d; }
  vec2 d=mix(p,img-p,step(0.,s)); s*=clamp(d/hedge,0.,1.);
  if(person>.5&&dot(s,s)>0.) s*=smoothstep(.2,.8,max(who(p),who(p+s))); // 背景は動かさない
  return p+s;
}
void main(){
  vec2 f=vec2(v.x,flip>.5?1.-v.y:v.y);
  vec2 p=region.xy+f*region.zw;
  if(p.x<0.||p.y<0.||p.x>img.x||p.y>img.y){o=vec4(0.);return;}
  vec2 q=p;
  if(original<.5){
    vec2 C=img*.5, d=(p-C)/lens.z; p=C+d*(1.+lens.x*dot(d,d)/dot(C,C)); // SELFIE_CORRECTOR の warp() と同じ式
    vec2 e0=p-focus, ed=1.-abs(p-C)/C; float sg=min(img.x,img.y)*.32;
    p+=e0*lens.y*exp(-dot(e0,e0)/(2.*sg*sg))*clamp(min(ed.x,ed.y),0.,1.); if(nh>0) p=longer(head(p)); q=p;
    vec2 s=vec2(0.); float W=0.;
    for(int i=0;i<nw;i++){ vec2 e=(p-wp[i].xy)/wp[i].z; float a=max(0.,1.-dot(e,e)); a*=a; s+=wm[i]*a; W+=a; }
    q=p-s/max(1.,W);
    for(int i=0;i<ne;i++){ vec2 e=q-we[i].xy; float r=dot(e,e)/(we[i].z*we[i].z); if(r<1.){float a=1.-r; q=we[i].xy+e*(1.-we[i].w*a*a);} }
    q=clamp(q,vec2(.5),img-.5);
  }
  vec3 c=cubic((q-srcRect.xy)/srcRect.zw);
  if(original>.5){o=vec4(c,1.);return;}
  vec2 u=q/img;
  vec3 s=texture(small,u).rgb, b=texture(base,u).rgb; vec4 a=texture(m1,u), k=texture(m2,u);
  vec3 fine=c-s, mid=s-b;
  // 肌らしさ: 顔ごとの肌色との近さ × 顔からの距離
  float near=0., strict=0.; vec3 t=vec3(.75,.6,.52); float best=1e9; vec2 cb=chroma(b);
  for(int i=0;i<nf;i++){ vec2 e=(q-faces[i].xy)/faces[i].zw; float r=dot(e,e); float dc=distance(cb,chroma(tone[i]));
    if(r<best){best=r;t=tone[i];}
    float ly=smoothstep(.28,.5,lum(b)/max(.2,lum(tone[i])));
    near=max(near,(1.-smoothstep(.1,.2,dc))*ly);
    float by=1.-smoothstep(1.,1.7,r), th=min(.18,.8*length(chroma(tone[i]))); strict=max(strict,(1.-smoothstep(mix(.5,1.,by)*th*.5,mix(.55,1.,by)*th,dc))*ly*(1.-smoothstep(3.,9.,r))*mix(.85,1.,by)); }
  float skin=max(a.r*near,strict)*(1.-min(1.,a.g+a.b));
  // 涙袋と二重の線は、ならす加工の対象から外して立体感を残す
  float flat_=skin*(1.-.92*min(1.,texture(m3,u).g));
  c-=flat_*smooth_*mid;
  c-=flat_*smooth_*(1.-keep)*fine;
  // 毛穴: 小さくて暗い点を中心に埋める。明るい側の質感は多めに残し、輪郭やしわのような強い線は避ける
  float pd=flat_*pore*(1.-smoothstep(.1,.22,abs(lum(c-b))));
  c-=pd*(min(fine,0.)*.9+max(fine,0.)*.45)*(1.-smooth_*(1.-keep));
  c-=pd*(min(mid,0.)*.9+max(mid,0.)*.4)*(1.-smooth_);
  // 頬やおでこの広いムラをならし、もともと光が当たっている所にだけツヤを足す
  vec3 wd=b-texture(wide,u).rgb; float hl=clamp(lum(wd),0.,.12);
  c-=flat_*even_*.45*mix(vec3(lum(wd)),wd,.4);
  c+=skin*gloss*hl*1.5*(1.-c);
  vec2 dc=chroma(b)-chroma(t); float red=max(dc.x-.012,0.)*skin*even_*.8;
  c+=vec3(-red*.9,red*.25,red*.3); // 赤みを引いたぶん黄色く見えないように、青も少し足す
  float dark=clamp(lum(t)-lum(texture(wide,u).rgb),0.,.22); // 広い暗さだけを見て持ち上げ、涙袋の影の線は埋めない
  c+=k.r*(1.-min(1.,a.g*1.5))*under*dark*.75*t/max(.2,lum(t));
  // もともと明るい肌や明るい部分ほど弱めて、白飛びを防ぐ
  float w=skin*white*mix(.15,1.,clamp((.84-lum(t))/.26,0.,1.))*(1.-.8*smoothstep(.7,.95,lum(b))); vec3 up=1.-pow(max(1.-c,0.),vec3(1.+.55*w)); up=mix(up,vec3(lum(up)),.12*w); up.b+=.012*w; c=up; c.b+=skin*min(1.,white*1.1+even_*.15)*.55*max(0.,c.g-c.b); // 黄ぐすみを取って透明感を出す
  float pale=1.-smoothstep(.08,.2,chroma(t).x); c+=skin*glow*(.4+1.1*pale)*mix(vec3(.13,.0,.035),vec3(.17,.045,.0),pale)*(1.-c);
  c+=k.b*eye*(fine*.9+c*(1.-c)*.35);
  c=mix(c,lipC*(.3+1.15*lum(c)),a.b*lip*.6);
  c=mix(c,c*mix(vec3(1.),cheekC,.6)+.02,k.g*cheek*skin);
  float tw=texture(m3,u).r*teeth*smoothstep(.22,.42,lum(s))*(1.-smoothstep(.1,.2,chroma(s).x)); // 歯ぐきと口の奥は外す
  vec3 tc=mix(vec3(lum(c)),c,.35); c=mix(c,1.-pow(max(1.-tc,0.),vec3(1.35)),tw*.85);
  c+=sharp*1.1*fine*(1.-skin*.9)*smoothstep(.006,.03,abs(lum(fine))); // 目、眉、髪だけ。ざらつきは強めない
  if(bg>0.){ vec4 B=texture(bok,u); c=mix(c,B.rgb,B.a*min(1.,bg*8.)); }
  // シャドウとハイライト: まわりの明るさを見て、暗い側と明るい側だけを動かす。細部の濃淡はそのまま残る
  float zone=lum(b), dk=smoothstep(.0,.12,zone)*(1.-smoothstep(.3,.85,zone)), hi=smoothstep(.55,.95,zone);
  if(shadow!=0.) c=shadow>0.?1.-pow(max(1.-c,0.),vec3(1.+shadow*dk)):c*(1.+shadow*.6*dk);
  if(high!=0.) c=high>0.?1.-pow(max(1.-c,0.),vec3(1.+high*hi)):c*(1.+high*.16*hi*(1.-smoothstep(.85,1.,zone)));
  c=expo>0.?1.-pow(max(1.-c,0.),vec3(exp2(expo))):c*exp2(expo);
  float cy=clamp(lum(c),0.,1.), md=4.*cy*(1.-cy); c+=(vec3(.09,.012,-.09)*warm+vec3(.035,-.03,.03)*tint)*md; // 白と黒は染めない
  c=clamp(c,0.,1.); vec3 S=c*c*(3.-2.*c); c=contrast>=0.?mix(c,S,contrast):mix(c,2.*c-S,-contrast);
  c=mix(vec3(lum(c)),c,1.+sat);
  // フィルター。白と黒は染めず、中間の明るさにだけ薄く色をのせる
  if(famt>0.){ vec3 g=1.-pow(1.-c,vec3(1.+fgain.a)); g.b+=max(0.,min(g.r,g.g)-g.b)*fmix.z; float gy=clamp(lum(g),0.,1.); g+=fgain.rgb*4.*gy*(1.-gy);
    g=clamp(g,0.,1.); g=mix(g,g*g*(3.-2.*g),fmix.y); g=mix(vec3(lum(g)),g,fmix.x); g=fmix.w+g*(1.-fmix.w); c=mix(c,g,famt); }
  o=vec4(clamp(c,0.,1.),1.);
}`;

const OVAL=[10,338,297,332,284,251,389,356,454,323,361,288,397,365,379,378,400,377,152,148,176,149,150,136,172,58,132,93,234,127,162,21,54,103,67,109];
const EYES=[[33,7,163,144,145,153,154,155,133,173,157,158,159,160,161,246],[263,249,390,373,374,380,381,382,362,398,384,385,386,387,388,466]];
const BROWS=[[70,63,105,66,107,55,65,52,53,46],[300,293,334,296,336,285,295,282,283,276]];
const LIPO=[61,146,91,181,84,17,314,405,321,375,291,409,270,269,267,0,37,39,40,185];
const LIPI=[78,95,88,178,87,14,317,402,318,324,308,415,310,311,312,13,82,81,80,191];
const UNDER=[[33,7,163,144,145,153,154,155,133,244,233,232,231,230,229,228,31,226],[263,249,390,373,374,380,381,382,362,464,453,452,451,450,449,448,261,446]];
const JAW=[[132,172,136,150],[361,397,365,379]];

// g: 色味rgb, 明るさ / m: 彩度, コントラスト, 黄ばみ取り, 黒の淡さ。どれも透明感のある薄い色にそろえる
export const FILTERS={
  none:{name:'なし',g:[0,0,0,0],m:[1,0,0,0]},
  clear:{name:'透明感',g:[-.004,.002,.016,.2],m:[.97,.06,.2,0]},
  sakura:{name:'さくら',g:[.018,-.006,.012,.14],m:[1,.03,.14,0]},
  asa:{name:'朝の光',g:[.013,.004,-.001,.17],m:[1,.04,.06,0]},
  milk:{name:'ミルク',g:[.006,.002,.004,.24],m:[.88,0,.14,.02]},
  sora:{name:'青空',g:[-.014,.003,.022,.1],m:[1.05,.08,.12,0]},
  film:{name:'フィルム',g:[.012,.002,-.006,.1],m:[.86,.12,0,.03]},
};

export const canP3=()=>{ try{ return matchMedia('(color-gamut: p3)').matches && 'drawingBufferColorSpace' in WebGL2RenderingContext.prototype && 'unpackColorSpace' in WebGL2RenderingContext.prototype &&
  document.createElement('canvas').getContext('2d',{colorSpace:'display-p3'}).getContextAttributes().colorSpace==='display-p3'; }catch{ return false; } };

// バーを最大にしたときの実際の強さ。ここまでなら自然に見える、という上限にしてある
const CAP={smooth:.5,pore:.5,keep:.4,white:.4,glow:.4,gloss:.8,even:.4,under:.45,eye:.6,lip:.6,cheek:.35,teeth:.7,expo:.35,contrast:.24,sat:.2,warm:.45,shadow:.5,high:.5,tint:.5,sharp:.6,big:.5,slim:.5,nose:.6};

export class Engine{
  constructor(canvas){
    this.canvas=canvas; this.space=canP3()?'display-p3':'srgb';
    canvas.addEventListener('webglcontextlost',e=>e.preventDefault());
    canvas.addEventListener('webglcontextrestored',()=>{ this.init(); if(this.img){ const f=this.faces,p=this.personMask; this.refresh(); this.setFaces(f); if(p) this.setPerson(p); this.onrestore?.(); } });
    this.init();
  }
  init(){
    const gl=this.gl=this.canvas.getContext('webgl2',{alpha:true,antialias:false,premultipliedAlpha:true});
    if(!gl) throw new Error('webgl2');
    if(this.space==='display-p3'){ gl.drawingBufferColorSpace='display-p3'; gl.unpackColorSpace='display-p3'; }
    this.half=!!(gl.getExtension('EXT_color_buffer_half_float')||gl.getExtension('EXT_color_buffer_float'));
    const buf=gl.createBuffer(); gl.bindBuffer(gl.ARRAY_BUFFER,buf);
    gl.bufferData(gl.ARRAY_BUFFER,new Float32Array([-1,-1,3,-1,-1,3]),gl.STATIC_DRAW);
    gl.enableVertexAttribArray(0); gl.vertexAttribPointer(0,2,gl.FLOAT,false,0,0);
    this.pBlur=this.prog(BLUR); this.pBi=this.prog(BILATERAL); this.pJoint=this.prog(JOINT); this.pBok=this.prog(BOKEH); this.pFin=this.prog(FINAL);
    this.fbo=gl.createFramebuffer(); this.tex={};
  }
  prog(fs){
    const gl=this.gl,p=gl.createProgram();
    for(const [type,s] of [[gl.VERTEX_SHADER,VS],[gl.FRAGMENT_SHADER,fs]]){
      const h=gl.createShader(type); gl.shaderSource(h,s); gl.compileShader(h);
      if(!gl.getShaderParameter(h,gl.COMPILE_STATUS)&&!gl.isContextLost()) throw new Error(gl.getShaderInfoLog(h));
      gl.attachShader(p,h);
    }
    gl.bindAttribLocation(p,0,'p'); gl.linkProgram(p);
    const loc={}; return {p,u:n=>loc[n]??=gl.getUniformLocation(p,n)};
  }
  // 名前つきテクスチャを用意する。src は canvas か {w,h}。大きさが同じなら使い回す
  put(name,src,half=false){
    const gl=this.gl,old=this.tex[name],ow=src.w??src.width,oh=src.h??src.height;
    if(old&&old.w===ow&&old.h===oh&&old.half===half){ if(src.getContext){ gl.bindTexture(gl.TEXTURE_2D,old.t); gl.texSubImage2D(gl.TEXTURE_2D,0,0,0,gl.RGBA,gl.UNSIGNED_BYTE,src); } return old; }
    if(old) gl.deleteTexture(old.t);
    const t=gl.createTexture(); gl.bindTexture(gl.TEXTURE_2D,t);
    if(src.getContext) gl.texImage2D(gl.TEXTURE_2D,0,gl.RGBA8,gl.RGBA,gl.UNSIGNED_BYTE,src);
    else if(half) gl.texImage2D(gl.TEXTURE_2D,0,gl.RGBA16F,src.w,src.h,0,gl.RGBA,gl.HALF_FLOAT,null);
    else gl.texImage2D(gl.TEXTURE_2D,0,gl.RGBA8,src.w,src.h,0,gl.RGBA,gl.UNSIGNED_BYTE,null);
    for(const [k,v] of [[gl.TEXTURE_MIN_FILTER,gl.LINEAR],[gl.TEXTURE_MAG_FILTER,gl.LINEAR],[gl.TEXTURE_WRAP_S,gl.CLAMP_TO_EDGE],[gl.TEXTURE_WRAP_T,gl.CLAMP_TO_EDGE]]) gl.texParameteri(gl.TEXTURE_2D,k,v);
    return this.tex[name]={t,w:ow,h:oh,half};
  }
  drop(...names){ for(const n of names) if(this.tex[n]){ this.gl.deleteTexture(this.tex[n].t); delete this.tex[n]; } }
  pass(prog,from,to,dx,dy,guide){
    const gl=this.gl,o=this.tex[to]; gl.bindFramebuffer(gl.FRAMEBUFFER,this.fbo);
    gl.framebufferTexture2D(gl.FRAMEBUFFER,gl.COLOR_ATTACHMENT0,gl.TEXTURE_2D,o.t,0);
    gl.viewport(0,0,o.w,o.h); gl.useProgram(prog.p); gl.activeTexture(gl.TEXTURE0); gl.bindTexture(gl.TEXTURE_2D,this.tex[from].t);
    gl.uniform1i(prog.u('t'),0); if(guide){ gl.activeTexture(gl.TEXTURE1); gl.bindTexture(gl.TEXTURE_2D,this.tex[guide].t); gl.uniform1i(prog.u('g'),1); } gl.uniform2f(prog.u('d'),dx,dy); gl.drawArrays(gl.TRIANGLES,0,3);
  }
  crop(x,y,w,h,ow,oh,raw=false){
    const c=document.createElement('canvas'); c.width=ow; c.height=oh;
    const g=c.getContext('2d',{colorSpace:this.space}); g.imageSmoothingQuality='high';
    const t=this.turn, N=this.nx, W=t&1?this.h:this.w, H=t&1?this.w:this.h; // W,H は回転前の大きさ
    if(!t) g.drawImage(this.img,x*N,y*this.ny,w*N,h*this.ny,0,0,ow,oh);
    else { // 元の写真の該当範囲だけを、向きを変えながら写す
      const [X,Y,a,b]=t===1?[y,H-x-w,h,w]:t===2?[W-x-w,H-y-h,w,h]:[W-y-h,x,h,w], [p,q]=t&1?[oh,ow]:[ow,oh];
      g.save(); g.translate(ow/2,oh/2); g.rotate(t*Math.PI/2); g.drawImage(this.img,X*N,Y*this.ny,a*N,b*this.ny,-p/2,-q/2,p,q); g.restore(); }
    if(!raw) for(const p of this.patches) if(p.x<x+w&&p.y<y+h&&p.x+p.n>x&&p.y+p.n>y) g.drawImage(p.c,(p.x-x)*ow/w,(p.y-y)*oh/h,p.n*ow/w,p.n*oh/h);
    return c;
  }
  load(img,w,h){
    this.img=img; this.turn=0; this.w=w; this.h=h; this.nx=img.naturalWidth/w; this.ny=img.naturalHeight/h; this.spots=[]; this.patches=[]; this.personMask=null; this.bokKey=null;
    this.refresh(); this.setFaces([]);
  }
  // 90度ずつ右へ回す。t は元の向きから数えた回数、lms はその向きで見つけた顔、spots はその向きの座標
  setTurn(t,lms,spots){
    const d=(t-this.turn+4)%4; if(!d) return false; let m=this.personMask;
    for(let i=0;i<d;i++){ [this.w,this.h]=[this.h,this.w]; if(m){ const n={w:m.h,h:m.w,data:new Float32Array(m.data.length)}; for(let y=0;y<n.h;y++)for(let x=0;x<n.w;x++) n.data[y*n.w+x]=m.data[(m.h-1-x)*m.w+y]; m=n; } }
    this.turn=t; this.personMask=m; this.patches=[]; this.spots=[]; this.refresh(); this.setFaces(lms); this.setSpots(spots); return true;
  }
  refresh(){
    const {w,h}=this,k=Math.min(1,1600/Math.max(w,h));
    this.work=this.crop(0,0,w,h,Math.round(w*k),Math.round(h*k)); this.put('view',this.work);
  }
  // 撮影中の映像を1コマ受け取る。見せる絵は長い辺 show px、肌などの分析は長い辺 limit px で行う。lms があるときだけ顔の位置を更新する
  frame(video,show,limit,lms,retone){
    const w=video.videoWidth,h=video.videoHeight,fit=n=>{ const k=Math.min(1,n/Math.max(w,h)); return [Math.round(w*k),Math.round(h*k)]; },[W,H]=fit(show),[a,b]=fit(Math.min(show,limit));
    const sized=(c,W,H)=>{ if(c&&c.width===W&&c.height===H) return c; c=document.createElement('canvas'); c.width=W; c.height=H; return c; }, paint=(c,src)=>{ const g=c.getContext('2d',{colorSpace:this.space}); g.imageSmoothingQuality='high'; g.drawImage(src,0,0,c.width,c.height); };
    if(this.w!==W||this.h!==H||!this.live){ this.geo=[]; retone=true; }
    this.live=sized(this.live,W,H); this.work=this.mini=sized(this.mini,a,b); this.w=W; this.h=H; this.patches=[]; this.personMask=null;
    paint(this.live,video); paint(this.mini,this.live); this.put('detail',this.live); this.put('view',this.mini);
    if(lms||!this.tex.m1){ const old=this.geo||[]; this.geometry(lms||[]); if(retone||old.length!==this.geo.length) this.tones(); else this.geo.forEach((f,i)=>f.tone=old[i].tone); this.masks(this.geo,this.size); }
    this.maps();
  }
  // lms: FaceLandmarker の faceLandmarks (0..1)
  setFaces(lms){ this.faces=lms; this.geometry(lms); this.tones(); this.masks(this.geo,this.size); this.maps(); }
  geometry(lms){
    const {w,h}=this,L=Math.max(w,h);
    const F=this.geo=lms.slice(0,MAXF).map(l=>{
      const P=i=>[l[i].x*w,l[i].y*h], d=(a,b)=>Math.hypot(P(a)[0]-P(b)[0],P(a)[1]-P(b)[1]);
      const xs=OVAL.map(i=>P(i)[0]),ys=OVAL.map(i=>P(i)[1]);
      const x0=Math.min(...xs),x1=Math.max(...xs),y0=Math.min(...ys),y1=Math.max(...ys);
      const size=Math.max(d(234,454),d(10,152)*.72);
      return {P,d,size,box:[(x0+x1)/2,(y0+y1)/2,(x1-x0)/2,(y1-y0)/2]};
    });
    this.size=F.length?F.map(f=>f.size).sort((a,b)=>a-b)[F.length>>1]:L*.3;
  }
  // 一番大きい顔の幅が、写真の短い辺に占める割合。大きいほど近くで撮っている
  closeness(){ return this.geo?.length?Math.max(...this.geo.map(f=>f.d(234,454)))/Math.min(this.w,this.h):0; }
  // 肌色の基準
  tones(){
    const {w,h,work,geo:F}=this,W=work.width,H=work.height,g=work.getContext('2d',{colorSpace:this.space});
    for(const f of F){
      const r=Math.max(1,Math.round(f.size*W/w*.03)), v=[[],[],[]],n=2*r+1;
      for(const i of [50,280,205,425,151,101,330]){ const [cx,cy]=f.P(i).map((n,j)=>Math.round(j?n*H/h:n*W/w)); if(cx-r<0||cy-r<0||cx+r>=W||cy+r>=H) continue;
        const px=g.getImageData(cx-r,cy-r,n,n,{colorSpace:this.space}).data; for(let j=0;j<n*n;j+=Math.max(1,r>>2)) for(let c=0;c<3;c++) v[c].push(px[j*4+c]/255); }
      f.tone=v.map(a=>a.length?a.sort((m,n)=>m-n)[Math.floor(a.length*.55)]:.65);
    }
    // 写真を明るくする余地 (0..1.8)。肌がもう明るければ 0 に近い
    const T=F.length?F[0].tone:null; this.room=T?Math.min(1.8,Math.max(0,(.84-(T[0]*.299+T[1]*.587+T[2]*.114))/.26)):.5;
    // 肌の黄ばみ (0..1)。白熱灯などで黄色くかぶった写真ほど 1 に近い
    this.yellow=T?Math.min(1,Math.max(0,(T[1]-T[2]-.07)/.12)):0;
  }
  maps(){
    const {w,size,work}=this,W=work.width,H=work.height,S={w:W,h:H}, k=W/w, r1=Math.max(1.2,size*k*.009), r2=Math.max(3,size*k*.05), px1=[1/W,1/H];
    for(const n of ['tmp','small','base']) this.put(n,S,this.half);
    this.pass(this.pBlur,'view','tmp',r1*px1[0],0); this.pass(this.pBlur,'tmp','small',0,r1*px1[1]);
    this.pass(this.pBi,'small','tmp',r2*px1[0],0); this.pass(this.pBi,'tmp','base',0,r2*px1[1]);
    this.pass(this.pBi,'base','tmp',r2*.6*px1[0],0); this.pass(this.pBi,'tmp','base',0,r2*.6*px1[1]);
    const q=.25,Q={w:Math.max(1,Math.round(W*q)),h:Math.max(1,Math.round(H*q))},r3=size*k*.17;
    this.put('wt',Q,this.half); this.put('wide',Q,this.half);
    this.pass(this.pBi,'base','wt',r3/W,0); this.pass(this.pBi,'wt','wide',0,r3/H); this.bokKey=null;
  }
  // m: {data:Float32Array(人物らしさ 0..1), w, h}
  setPerson(m){
    this.personMask=m; const c=document.createElement('canvas'); c.width=m.w; c.height=m.h; const g=c.getContext('2d'),d=g.createImageData(m.w,m.h);
    for(let i=0;i<m.data.length;i++){ d.data[i*4]=d.data[i*4+1]=d.data[i*4+2]=m.data[i]*255; d.data[i*4+3]=255; } g.putImageData(d,0,0);
    const S={w:this.work.width,h:this.work.height},r=Math.max(S.w,S.h)*.014; this.put('pr',c); this.put('pt',S); this.put('pm',S);
    this.pass(this.pJoint,'pr','pt',r/S.w,0,'small'); this.pass(this.pJoint,'pt','pm',0,r/S.h,'small');
    this.pass(this.pJoint,'pm','pt',r*.6/S.w,0,'small'); this.pass(this.pJoint,'pt','pm',0,r*.6/S.h,'small'); this.drop('pr','pt'); this.bokKey=null;
  }
  // 描く前の準備。背景ぼかしは強さが変わったときだけ計算する
  prep(s){
    if(!s.bg||!this.personMask){ if(!this.tex.bok) this.put('bok',{w:1,h:1}); return; }
    if(this.bokKey===s.bg) return; this.bokKey=s.bg;
    const W=this.work.width,H=this.work.height,r=Math.max(W,H)*(.004+.015*s.bg); this.put('bok',{w:Math.max(1,W>>1),h:Math.max(1,H>>1)},this.half); const Q={w:this.tex.bok.w,h:this.tex.bok.h}; this.pass(this.pBok,'view','bok',r/W,r/H,'pm');
    this.put('bt',Q,this.half); this.pass(this.pBlur,'bok','bt',r*.14/W,0); this.pass(this.pBlur,'bt','bok',0,r*.14/H); this.drop('bt'); // 粒の跡をならす
  }

  // ---- タップで消す ----
  // 表示上の点を、ゆがみ・輪郭の補正をさかのぼって元の写真の点に直す
  source(s,x,y){
    const L=this.lens(s); [x,y]=this.lensMap(L,x,y); const W=this.warps(s); [x,y]=this.headMap(W,x,y); let sx=0,sy=0,sw=0;
    for(let i=0;i<W.p.length/4;i++){ const R=W.p[i*4+2],ex=(x-W.p[i*4])/R,ey=(y-W.p[i*4+1])/R,a=Math.max(0,1-ex*ex-ey*ey)**2; sx+=W.m[i*2]*a; sy+=W.m[i*2+1]*a; sw+=a; }
    x-=sx/Math.max(1,sw); y-=sy/Math.max(1,sw);
    for(let i=0;i<W.e.length/4;i++){ const [cx,cy,R,k]=W.e.slice(i*4,i*4+4),r=((x-cx)**2+(y-cy)**2)/(R*R); if(r<1){ const g=1-k*(1-r)**2; x=cx+(x-cx)*g; y=cy+(y-cy)*g; } }
    return [x,y];
  }
  // spots: [x,y,半径] の配列 (元の写真のpx)
  setSpots(spots){
    if(spots===this.spots) return false; let n=0; while(n<spots.length&&n<this.spots.length&&spots[n]===this.spots[n]) n++;
    this.patches.length=n; for(;n<spots.length;n++) this.patches.push(this.heal(...spots[n]));
    this.spots=spots; this.refresh(); this.maps(); if(this.personMask) this.setPerson(this.personMask); return true;
  }
  // まわりのきれいな肌を元の画素のまま移し、境目の色の差をなめらかに埋める
  heal(X,Y,R){
    R=Math.max(3,R); const M=Math.ceil(R*3.6),x0=Math.round(X)-M,y0=Math.round(Y)-M,N=2*M+1,g=this.crop(x0,y0,N,N,N,N).getContext('2d'),A=g.getImageData(0,0,N,N,{colorSpace:this.space}).data;
    const inside=(x,y)=>x+x0>=0&&y+y0>=0&&x+x0<this.w&&y+y0<this.h, q=Math.max(1,R*.12), K=24;
    const avg=(x,y)=>{ const o=[0,0,0]; let n=0; for(let j=-2;j<=2;j++)for(let i=-2;i<=2;i++){ const a=Math.min(N-1,Math.max(0,Math.round(x+i*q/2))),b=Math.min(N-1,Math.max(0,Math.round(y+j*q/2)));if(!inside(a,b)) continue; const p=(b*N+a)*4; for(let c=0;c<3;c++) o[c]+=A[p+c]; n++; } return o.map(v=>v/Math.max(1,n)); };
    const ringOf=(cx,cy)=>Array.from({length:K},(_,i)=>avg(cx+Math.cos(i/K*6.2832)*R,cy+Math.sin(i/K*6.2832)*R));
    const T=ringOf(M,M); let best=null;
    for(const dist of [2.15,2.5]) for(let a=0;a<16;a++){ const dx=Math.round(Math.cos(a/16*6.2832)*R*dist),dy=Math.round(Math.sin(a/16*6.2832)*R*dist); let bad=0;
      for(const [i,j] of [[-1,-1],[1,-1],[-1,1],[1,1]]) if(!inside(M+dx+i*R,M+dy+j*R)) bad=1; if(bad) continue;
      const C=ringOf(M+dx,M+dy),mid=[0,.5].flatMap(f=>f?Array.from({length:8},(_,i)=>avg(M+dx+Math.cos(i*.7854)*R*f,M+dy+Math.sin(i*.7854)*R*f)):[avg(M+dx,M+dy)]);
      const df=C.map((c,i)=>c.map((v,k)=>T[i][k]-v)), m=[0,1,2].map(k=>df.reduce((s,d)=>s+d[k],0)/K); let cost=0;
      for(const d of df) for(let k=0;k<3;k++) cost+=(d[k]-m[k])**2+.15*m[k]**2;                       // 境目が合うか、色が近いか
      const mc=[0,1,2].map(k=>C.reduce((s,c)=>s+c[k],0)/K); for(const c of mid) for(let k=0;k<3;k++) cost+=2*(c[k]-mc[k])**2; // 移す側に別のシミがないか
      if(!best||cost<best.cost) best={cost,dx,dy,df}; }
    const n=2*Math.ceil(R)+3,h=(n-1)/2,c=document.createElement('canvas'); c.width=c.height=n; const o=c.getContext('2d',{colorSpace:this.space}),D=new ImageData(n,n,{colorSpace:this.space});
    if(best) for(let y=0;y<n;y++)for(let x=0;x<n;x++){ const ex=x-h,ey=y-h,r=Math.hypot(ex,ey); if(r>=R) continue; const w=[0,0,0]; let W=0;
      for(let i=0;i<K;i++){ const d=1/((ex-Math.cos(i/K*6.2832)*R)**2+(ey-Math.sin(i/K*6.2832)*R)**2+.5); W+=d; for(let k=0;k<3;k++) w[k]+=best.df[i][k]*d; }
      const p=((M+best.dy+ey)*N+M+best.dx+ex)*4,t=(y*n+x)*4; for(let k=0;k<3;k++) D.data[t+k]=A[p+k]+w[k]/W; const z=Math.min(1,(1-r/R)/.22); D.data[t+3]=255*z*z*(3-2*z); }
    o.putImageData(D,0,0); return {c,n,x:Math.round(X)-h,y:Math.round(Y)-h};
  }
  // 指のずれと大きさを直す。押した所の近くで、まわりと色が違う部分の中心と広がりを探す
  snap(X,Y,R){
    const M=Math.ceil(R*3.2),x0=Math.round(X)-M,y0=Math.round(Y)-M,k=Math.min(1,96/(2*M+1)),n=Math.max(9,Math.round((2*M+1)*k)),A=this.crop(x0,y0,2*M+1,2*M+1,n,n).getContext('2d').getImageData(0,0,n,n).data;
    const L=new Float32Array(n*n); for(let i=0;i<n*n;i++) L[i]=A[i*4]*.15+A[i*4+1]*.7+A[i*4+2]*.15;
    const h=n/2,near=[]; for(let y=0;y<n;y++)for(let x=0;x<n;x++) if(Math.hypot(x-h,y-h)<R*2.2*k) near.push(L[y*n+x]); near.sort((a,b)=>a-b); const med=near[near.length*.6|0]; let sx=0,sy=0,sw=0;
    for(let y=0;y<n;y++)for(let x=0;x<n;x++){ const d=med-L[y*n+x]-5,r=Math.hypot(x+.5-h,y+.5-h)/(R*2*k); if(d<=0||d>110||r>=1) continue; const w=d*(1-r); sx+=w*(x+.5); sy+=w*(y+.5); sw+=w; }
    let cx=h,cy=h; if(sw>20){ const dx=sx/sw-h,dy=sy/sw-h,l=Math.hypot(dx,dy),m=Math.min(1,R*1.2*k/(l||1)); cx+=dx*m; cy+=dy*m; }
    // 縁の明るさが外側と同じになるまで円を広げる
    const ring=r=>{ let s=0; for(let i=0;i<32;i++){ const x=Math.min(n-1,Math.max(0,Math.round(cx-.5+Math.cos(i*.19635)*r))),y=Math.min(n-1,Math.max(0,Math.round(cy-.5+Math.sin(i*.19635)*r))); s+=L[y*n+x]; } return s/32; };
    let best=R; if(sw>20) for(const f of [.6,.75,.9,1.05,1.2,1.4,1.6,1.8]){ best=R*f; if(ring(best*k*1.35)-ring(best*k)<1.2) break; }
    return [X+(cx-h)/k,Y+(cy-h)/k,best*1.12];
  }
  masks(F,size){
    const {w,h}=this,k=Math.min(1,1200/Math.max(w,h)),W=Math.round(w*k),H=Math.round(h*k);
    const make=draw=>{ const c=document.createElement('canvas'); c.width=W;c.height=H; const g=c.getContext('2d'); g.fillStyle='#000'; g.fillRect(0,0,W,H); g.globalCompositeOperation='lighter'; g.lineJoin='round'; g.scale(k,k); F.forEach(f=>draw(g,f)); return c; };
    const poly=(g,f,...sets)=>{ g.beginPath(); for(const s of sets){ s.forEach((i,n)=>g[n?'lineTo':'moveTo'](...f.P(i))); g.closePath(); } };
    const a=make((g,f)=>{
      // 検出される輪郭はおでこの途中までなので、生え際まで上に広げる (髪は明るさの判定で外れる)
      const t=f.P(10),c=f.P(152),b=f.P(168),up=[t[0]-c[0],t[1]-c[1]],n=up[0]**2+up[1]**2,ht=((t[0]-b[0])*up[0]+(t[1]-b[1])*up[1])/n;
      g.beginPath(); OVAL.forEach((i,j)=>{ const p=f.P(i),e=Math.max(0,((p[0]-b[0])*up[0]+(p[1]-b[1])*up[1])/n/ht)*.26; g[j?'lineTo':'moveTo'](p[0]+up[0]*e,p[1]+up[1]*e); }); g.closePath(); g.fillStyle='#f00'; g.fill();
      g.fillStyle=g.strokeStyle='#0f0'; g.lineWidth=f.size*.03;
      for(const e of EYES){ poly(g,f,e); g.fill(); g.stroke(); }
      g.lineWidth=f.size*.012; for(const e of BROWS){ poly(g,f,e); g.fill(); g.stroke(); }
      g.fillStyle='#00f'; poly(g,f,LIPO,LIPI); g.fill('evenodd');
      g.fillStyle='#0f0'; poly(g,f,LIPI); g.fill();
    });
    const b=make((g,f)=>{
      g.fillStyle='#f00'; for(const e of UNDER){ poly(g,f,e); g.fill(); }
      g.fillStyle='#00f'; for(const e of EYES){ poly(g,f,e); g.fill(); }
      for(const [i,j] of [[50,205],[280,425]]){ const p=f.P(i),q=f.P(j),x=(p[0]+q[0])/2,y=(p[1]+q[1])/2,r=f.size*.2;
        const G=g.createRadialGradient(x,y,0,x,y,r); G.addColorStop(0,'rgb(0,220,0)'); G.addColorStop(.5,'rgb(0,110,0)'); G.addColorStop(1,'rgb(0,0,0)'); g.fillStyle=G; g.fillRect(x-r,y-r,2*r,2*r); }
    });
    const t=make((g,f)=>{ poly(g,f,LIPI); g.fillStyle='#f00'; g.fill();
      g.strokeStyle='rgb(0,86,0)'; g.lineCap='round'; for(const e of EYES) for(const [ids,ws] of [[e.slice(0,9),[.21,.17,.13]],[[...e.slice(8),e[0]],[.13,.105,.08]]]) for(const w of ws){ g.beginPath(); ids.forEach((i,n)=>g[n?'lineTo':'moveTo'](...f.P(i))); g.lineWidth=f.size*w; g.stroke(); } });
    const r=size*k*.014;
    for(const [n,c,m] of [['m1',a,1],['m2',b,.8],['m3',t,.35]]){ this.put('mc',c); this.put('mt',{w:W,h:H}); this.pass(this.pBlur,'mc','mt',r*m/W,0); this.put(n,{w:W,h:H}); this.pass(this.pBlur,'mt',n,0,r*m/H); }
  }
  // シェーダーの head() と同じ計算
  headMap(W,x,y){
    const N=W.hc.length/4,R=(i,x,y)=>{ const [cx,cy,a,b]=W.hc.slice(i*4,i*4+4),[u,v]=W.hx.slice(i*4,i*4+2),ex=x-cx,ey=y-cy; return Math.hypot((ex*v-ey*u)/a,(ex*u+ey*v)/b); }, st=(a,b,t)=>{ t=Math.min(1,Math.max(0,(t-a)/(b-a))); return t*t*(3-2*t); };
    let sx=0,sy=0; for(let i=0;i<N;i++){ const [ax,ay,k,l]=W.hx.slice(i*4,i*4+4),r=R(i,x,y); if(k<=0||r>=2.4) continue; let w=(.55+.45*st(0,1,r))*(1-st(1.2,2.4,r)); for(let j=0;j<N;j++) if(j!==i) w*=st(.8,1.6,R(j,x,y)); sx+=(x-W.hc[i*4])*k*w; sy+=(y-W.hc[i*4+1])*k*w; }
    const g=(s,v,n)=>s*Math.min(1,Math.max(0,(s>=0?n-v:v)/W.hedge)); x+=g(sx,x,this.w); y+=g(sy,y,this.h); sx=sy=0;
    for(let i=0;i<N;i++){ const [T,B,H]=W.hl.slice(i*3,i*3+3); if(B<=0) continue; const [cx,cy,a,b]=W.hc.slice(i*4,i*4+4),[ax,ay]=W.hx.slice(i*4,i*4+2),ex=x-cx,ey=y-cy,t=(ex*ax+ey*ay)/b,v=Math.abs(ex*ay-ey*ax)/a; if(t>2.6||v>2.2||t<-2.2) continue;
      let d=-T+(T+B)*Math.min(1,Math.max(0,t*.5+.5)); d*=d<0?1-st(1/(1+H),1,Math.hypot(v/1.2,t/(1+H))):(1-st(1,2.2,t))*(1-(this.personMask?st(1.2,2.2,v)+(st(.65,1.3,v)-st(1.2,2.2,v))*st(.7,1.2,t):st(1.05,1.7,v)));
      for(let j=0;j<N;j++) if(j!==i) d*=st(.8,1.6,R(j,x,y)); sx+=ax*d; sy+=ay*d; }
    sx=g(sx,x,this.w); sy=g(sy,y,this.h); if((sx||sy)&&this.personMask){ const m=st(.2,.8,Math.max(this.personAt(x,y),this.personAt(x+sx,y+sy))); sx*=m; sy*=m; } return [x+sx,y+sy];
  }
  personAt(x,y){ const m=this.personMask,i=Math.min(m.w-1,Math.max(0,Math.floor(x/this.w*m.w))),j=Math.min(m.h-1,Math.max(0,Math.floor(y/this.h*m.h))); return m.data[j*m.w+i]; }
  // 額の上から頭のてっぺんまでの長さ (顔の縦の半分を1とする)。髪の分だけ、額のまわりの動きを吸収できる
  crown(f,c,ax,hy,w){
    if(!this.personMask) return .35; let H=9; for(const v of [-.3,0,.3]){ let t=1; while(t<1.9){ const x=c[0]-ax[0]*t*hy+ax[1]*v*w,y=c[1]-ax[1]*t*hy-ax[0]*v*w; if(x<0||y<0||x>=this.w||y>=this.h||this.personAt(x,y)<.5) break; t+=.03; } H=Math.min(H,t-1); }
    return Math.min(.7,Math.max(.1,H));
  }
  warps(s){
    const p=[],m=[],e=[],hc=[],hx=[],hl=[]; let max=0,hmax=0;
    const on=i=>(s.slim||s.long)&&!s.skip?.includes(i);
    if(this.geo.some((f,i)=>on(i))) this.geo.forEach((f,i)=>{ const a=f.P(10),b=f.P(152),L=Math.hypot(b[0]-a[0],b[1]-a[1])||1,hy=L*.525,w=Math.max(f.d(234,454)*.525,hy*.7),k=on(i)?s.slim*CAP.slim*.15:0,l=on(i)?(s.long||0)*.09:0;
      hc.push((a[0]+b[0])/2,(a[1]+b[1])/2,w,hy); hx.push((b[0]-a[0])/L,(b[1]-a[1])/L,k,0); const c=[(a[0]+b[0])/2,(a[1]+b[1])/2],H=l?this.crown(f,c,hx.slice(-4,-2),hy,w):1,all=2*l*hy,T=Math.min(.4*all,.12*H*hy); hl.push(T,all-T,H); hmax+=k*1.6*Math.max(w,hy)+all; });
    for(const [i,f] of this.geo.entries()){
      const mid=f.P(1), ax=f.P(10), bx=f.P(152), L=Math.hypot(bx[0]-ax[0],bx[1]-ax[1])||1, n=[(bx[1]-ax[1])/L,-(bx[0]-ax[0])/L];
      const push=(i,R,amt)=>{ const q=f.P(i), t=(q[0]-mid[0])*n[0]+(q[1]-mid[1])*n[1], g=-Math.sign(t)*amt*f.size; p.push(...q,R*f.size,0); m.push(n[0]*g,n[1]*g); max=Math.max(max,Math.abs(g)); };
      if(s.slim&&on(i)) for(const side of JAW) for(const j of side) push(j,.34,s.slim*CAP.slim*.012);
      if(s.nose) for(const i of [129,358]) push(i,.13,s.nose*CAP.nose*.03);
      if(s.big) for(const E of EYES){ const a=f.P(E[0]),b=f.P(E[8]),R=Math.hypot(a[0]-b[0],a[1]-b[1])*.95; e.push((a[0]+b[0])/2,(a[1]+b[1])/2,R,s.big*CAP.big*.2); max=Math.max(max,R*.08*s.big+1); }
    }
    return {p,m,e,hc,hx,hl,hedge:Math.max(1,...this.geo.map(f=>f.size*.35)),max:max*1.05+hmax+4};
  }
  // 以前のアプリ SELFIE_CORRECTOR の crop()。補正で出る余白が消える拡大率
  lens(s){
    const k=s.k,p=s.p,b=z=>(1+Math.max(0,k)/(z*z))*(1+Math.max(0,p))/z; let lo=1,hi=2;
    if(!k&&!p) hi=1; else for(let i=0;i<30;i++){ const m=(lo+hi)/2; if(b(m)>1) lo=m; else hi=m; }
    const g=this.geo.slice().sort((a,b)=>b.size-a.size)[0]; return {k,p,z:hi,f:g?g.P(1):[this.w*.5,this.h*.45]};
  }
  lensMap(L,x,y){
    const cx=this.w/2,cy=this.h/2,sg=Math.min(this.w,this.h)*.32,dx=(x-cx)/L.z,dy=(y-cy)/L.z,f=1+L.k*(dx*dx+dy*dy)/(cx*cx+cy*cy),u=cx+dx*f,v=cy+dy*f,fx=u-L.f[0],fy=v-L.f[1];
    const g=L.p*Math.exp(-(fx*fx+fy*fy)/(2*sg*sg))*Math.max(0,Math.min(1,1-Math.abs(u-cx)/cx,1-Math.abs(v-cy)/cy)); return [u+fx*g,v+fy*g];
  }
  // 出力の範囲を描くのに要る元画像の範囲
  need(s,r){
    const L=this.lens(s),m=this.warps(s).max; let x0=1e9,y0=1e9,x1=-1e9,y1=-1e9;
    for(let i=0;i<=12;i++)for(let j=0;j<=12;j++){ const [u,v]=this.lensMap(L,r[0]+r[2]*i/12,r[1]+r[3]*j/12); x0=Math.min(x0,u); x1=Math.max(x1,u); y0=Math.min(y0,v); y1=Math.max(y1,v); }
    const e=m+(L.z>1?Math.max(r[2],r[3])*.02:0), X=Math.max(0,Math.floor(x0-e)),Y=Math.max(0,Math.floor(y0-e)); return [X,Y,Math.min(this.w,Math.ceil(x1+e))-X,Math.min(this.h,Math.ceil(y1+e))-Y];
  }
  // region を target(null=画面) に描く。tex はその範囲をふくむソース
  draw(s,region,view,tex,rect,original=false,flip=true){
    const gl=this.gl,P=this.pFin,u=P.u; gl.viewport(...view); gl.useProgram(P.p);
    const P1=!!(this.personMask&&this.tex.pm); [tex,'small','base','m1','m2','wide','m3','bok',P1?'pm':'bok'].forEach((n,i)=>{ gl.activeTexture(gl.TEXTURE0+i); gl.bindTexture(gl.TEXTURE_2D,this.tex[n].t); gl.uniform1i(u(['src','small','base','m1','m2','wide','m3','bok','pm'][i]),i); });
    const N=this.lens(s); gl.uniform3f(u('lens'),N.k,N.p,N.z); gl.uniform2f(u('focus'),...N.f);
    const W=this.warps(s), f=(n,x)=>gl.uniform1f(u(n),x);
    gl.uniform4f(u('region'),...region); gl.uniform4f(u('srcRect'),...rect); gl.uniform2f(u('img'),this.w,this.h);
    f('flip',flip?1:0); f('original',original?1:0);
    gl.uniform1i(u('nw'),W.p.length/4); gl.uniform1i(u('ne'),W.e.length/4); gl.uniform1i(u('nf'),this.geo.length);
    if(W.p.length){ gl.uniform4fv(u('wp'),W.p); gl.uniform2fv(u('wm'),W.m); }
    if(W.e.length) gl.uniform4fv(u('we'),W.e);
    gl.uniform1i(u('nh'),W.hc.length/4); gl.uniform1f(u('hedge'),W.hedge); if(W.hc.length){ gl.uniform4fv(u('hc'),W.hc); gl.uniform4fv(u('hx'),W.hx); gl.uniform3fv(u('hl'),W.hl); } f('person',P1?1:0);
    if(this.geo.length){ gl.uniform4fv(u('faces'),this.geo.flatMap(g=>g.box)); gl.uniform3fv(u('tone'),this.geo.flatMap(g=>g.tone)); }
    f('keep',1-(1-s.keep)*CAP.keep); for(const k of ['white','under','eye','lip','cheek','sharp','glow','pore','gloss','teeth','expo','contrast','sat','warm','shadow','high','tint']) f(k,s[k]*CAP[k]);
    f('smooth_',s.smooth*CAP.smooth); f('even_',s.even*CAP.even); f('bg',this.personMask?s.bg:0);
    const rgb=h=>[1,3,5].map(i=>parseInt(h.slice(i,i+2),16)/255);
    gl.uniform3f(u('lipC'),...rgb(s.lipColor)); gl.uniform3f(u('cheekC'),1,.62,.62);
    const F=FILTERS[s.filter]||FILTERS.none; gl.uniform4f(u('fgain'),...F.g.slice(0,3),F.g[3]*Math.min(1,.35+this.room)); gl.uniform4f(u('fmix'),...F.m); f('famt',s.filter==='none'?0:s.famt);
    gl.drawArrays(gl.TRIANGLES,0,3);
  }
  // 拡大表示用に、見えている範囲だけ元の画素を読み込む
  detail(region,s,limit=2600){
    const a=this.need(s,region),b=[Math.max(0,region[0]),Math.max(0,region[1]),Math.min(this.w,region[0]+region[2]),Math.min(this.h,region[1]+region[3])]; // 加工前の表示にも使うので両方を含める
    const x=Math.floor(Math.min(a[0],b[0])),y=Math.floor(Math.min(a[1],b[1])),w=Math.ceil(Math.max(a[0]+a[2],b[2]))-x,h=Math.ceil(Math.max(a[1]+a[3],b[3]))-y;
    if(w<1||h<1) return null; const k=Math.min(1,limit/Math.max(w,h));
    this.put('detail',this.crop(x,y,w,h,Math.max(1,Math.round(w*k)),Math.max(1,Math.round(h*k)))); return [x,y,w,h];
  }
  // 加工前の表示用。消したシミも元のまま見せる
  rawView(region){
    const x=Math.max(0,Math.floor(region[0])),y=Math.max(0,Math.floor(region[1])),w=Math.min(this.w,Math.ceil(region[0]+region[2]))-x,h=Math.min(this.h,Math.ceil(region[1]+region[3]))-y,k=Math.min(1,1600/Math.max(w,h));
    this.put('raw',this.crop(x,y,w,h,Math.max(1,Math.round(w*k)),Math.max(1,Math.round(h*k)),true)); return [x,y,w,h];
  }
  screen(s,region,original,rect,tex='detail'){
    this.prep(s); const gl=this.gl; gl.bindFramebuffer(gl.FRAMEBUFFER,null);
    this.draw(s,region,[0,0,this.canvas.width,this.canvas.height],rect?tex:'view',rect||[0,0,this.w,this.h],original);
  }
  // 顔のまわりの小さな見本
  thumb(s,w,h,c=document.createElement('canvas')){
    const gl=this.gl,g=this.geo.slice().sort((a,b)=>b.size-a.size)[0]; let H=g?Math.min(this.h,g.box[3]*2*1.5):this.h,W=H*w/h; if(W>this.w){ W=this.w; H=W*h/w; }
    const x=Math.min(this.w-W,Math.max(0,(g?g.box[0]:this.w/2)-W/2)),y=Math.min(this.h-H,Math.max(0,(g?g.box[1]-g.box[3]*.12:this.h/2)-H/2));
    this.prep(s); this.put('out',{w,h}); gl.bindFramebuffer(gl.FRAMEBUFFER,this.fbo); gl.framebufferTexture2D(gl.FRAMEBUFFER,gl.COLOR_ATTACHMENT0,gl.TEXTURE_2D,this.tex.out.t,0);
    this.draw(s,[x,y,W,H],[0,0,w,h],'view',[0,0,this.w,this.h],false,false);
    c.width=w; c.height=h; const d=new ImageData(w,h,{colorSpace:this.space}); gl.readPixels(0,0,w,h,gl.RGBA,gl.UNSIGNED_BYTE,new Uint8Array(d.data.buffer)); c.getContext('2d',{colorSpace:this.space}).putImageData(d,0,0); this.drop('out'); return c;
  }
  // 元の解像度で書き出す。1024pxのタイルごとに処理するのでスマホのメモリでも足りる
  async export(s,type,quality,onprogress){
    let {w,h}=this,k=1,out,g;
    for(;;){ // ブラウザのキャンバス上限を実際に確かめる
      out=document.createElement('canvas'); out.width=Math.round(w*k); out.height=Math.round(h*k); g=out.getContext('2d',{colorSpace:this.space});
      if(g){ g.fillStyle='#fff'; g.fillRect(out.width-1,out.height-1,1,1); if(g.getImageData(out.width-1,out.height-1,1,1).data[3]===255){ g.clearRect(0,0,out.width,out.height); break; } }
      out.width=out.height=0; k*=.9; if(k<.2) throw new Error('canvas');
    }
    this.prep(s); const gl=this.gl,T=1024,cols=Math.ceil(out.width/T),rows=Math.ceil(out.height/T);
    let n=0;
    for(let r=0;r<rows;r++)for(let c=0;c<cols;c++){
      const ox=c*T,oy=r*T,tw=Math.min(T,out.width-ox),th=Math.min(T,out.height-oy), R=[ox/k,oy/k,tw/k,th/k];
      const [x,y,rw,rh]=this.need(s,R),x1=x+rw,y1=y+rh;
      this.put('tile',this.crop(x,y,x1-x,y1-y,x1-x,y1-y)); this.put('out',{w:tw,h:th});
      gl.bindFramebuffer(gl.FRAMEBUFFER,this.fbo); gl.framebufferTexture2D(gl.FRAMEBUFFER,gl.COLOR_ATTACHMENT0,gl.TEXTURE_2D,this.tex.out.t,0);
      this.draw(s,R,[0,0,tw,th],'tile',[x,y,x1-x,y1-y],false,false);
      if(gl.isContextLost()) throw new Error('gpu');
      const id=new ImageData(tw,th,{colorSpace:this.space}); gl.readPixels(0,0,tw,th,gl.RGBA,gl.UNSIGNED_BYTE,new Uint8Array(id.data.buffer)); g.putImageData(id,ox,oy);
      onprogress?.(++n/(rows*cols)); await new Promise(r=>setTimeout(r));
    }
    this.drop('tile','out');
    const blob=await new Promise(r=>out.toBlob(r,type,quality)), size=[out.width,out.height]; out.width=out.height=0;
    if(!blob) throw new Error('encode'); return {blob,w:size[0],h:size[1],scale:k};
  }
}

// ---- 撮影日時とカメラ名だけを引き継ぐ (位置情報は入れない) ----
export function readExif(buf){
  try{
    const d=new DataView(buf); if(d.getUint16(0)!==0xFFD8) return null;
    for(let p=2;p<d.byteLength-4;){
      const mk=d.getUint16(p),len=d.getUint16(p+2); if(mk===0xFFDA||(mk>>8)!==0xFF) break;
      if(mk===0xFFE1&&d.getUint32(p+4)===0x45786966){
        const b=p+10,le=d.getUint16(b)===0x4949,o={},want={0x10f:1,0x110:1,0x132:1,0x9003:1,0x9004:1,0x9011:1,0x829a:1,0x829d:1,0x8827:1,0x920a:1,0xa434:1};
        const ifd=q=>{ const n=d.getUint16(q,le); for(let i=0;i<n;i++){ const e=q+2+i*12,tag=d.getUint16(e,le),ty=d.getUint16(e+2,le),c=d.getUint32(e+4,le);
          if(tag===0x8769){ ifd(b+d.getUint32(e+8,le)); continue; } if(!want[tag]) continue;
          const sz=(ty===2?1:ty===3?2:ty===5?8:0)*c; if(!sz||sz>200) continue; const at=sz>4?b+d.getUint32(e+8,le):e+8;
          o[tag]={ty,c,v:ty===2?[...new Uint8Array(buf,at,c)]:ty===3?[d.getUint16(at,le)]:[d.getUint32(at,le),d.getUint32(at+4,le)]}; if(ty!==2) o[tag].c=1; } };
        ifd(b+d.getUint32(b+4,le)); return Object.keys(o).length?o:null;
      }
      p+=2+len;
    }
  }catch{} return null;
}
export async function writeExif(blob,o){
  if(!o||blob.type!=='image/jpeg') return blob;
  const tags=Object.keys(o).map(Number).sort((a,b)=>a-b),A=tags.filter(t=>t<0x8000),B=tags.filter(t=>t>=0x8000);
  const nA=A.length+1,a0=8,b0=a0+2+nA*12+4; let data=b0+2+B.length*12+4;
  const t=new DataView(new ArrayBuffer(data+tags.length*210)); t.setUint16(0,0x4D4D); t.setUint16(2,42); t.setUint32(4,8);
  const put=(e,g)=>{ const {ty,c,v}=o[g]; t.setUint16(e,g); t.setUint16(e+2,ty); t.setUint32(e+4,c); const sz=ty===2?c:ty===3?2:8; let at=e+8; if(sz>4){ t.setUint32(e+8,data); at=data; data+=sz+(sz&1); }
    if(ty===2) v.forEach((x,i)=>t.setUint8(at+i,x)); else if(ty===3) t.setUint16(at,v[0]); else { t.setUint32(at,v[0]); t.setUint32(at+4,v[1]); } };
  t.setUint16(a0,nA); A.forEach((g,i)=>put(a0+2+i*12,g)); const e=a0+2+A.length*12; t.setUint16(e,0x8769); t.setUint16(e+2,4); t.setUint32(e+4,1); t.setUint32(e+8,b0);
  t.setUint16(b0,B.length); B.forEach((g,i)=>put(b0+2+i*12,g));
  const h=new DataView(new ArrayBuffer(10)); h.setUint16(0,0xFFE1); h.setUint16(2,data+8); h.setUint32(4,0x45786966);
  return new Blob([blob.slice(0,2),h.buffer,new Uint8Array(t.buffer,0,data),blob.slice(2)],{type:'image/jpeg'});
}

// ---- 顔の検出 (この端末の中だけで動く) ----
const base=()=>new URL('./vendor/',document.baseURI).href;
const get=async(f,total,onbytes)=>{ const r=await fetch(base()+f); if(!r.ok) throw new Error(f+r.status); const rd=r.body.getReader(),parts=[]; let n=0; for(;;){ const {done,value}=await rd.read(); if(done) break; parts.push(value); n+=value.length; onbytes?.(n/total); }
  return Uint8Array.from(atob(JSON.parse(await new Blob(parts).text()).base64),c=>c.charCodeAt(0)); };
const wasm=()=>({wasmLoaderPath:base()+'vision_wasm_internal.js',wasmBinaryPath:base()+'vision_wasm_internal.wasm'});
let lm,sg,mode='IMAGE';
export function detector(onbytes){
  return lm??=(async()=>{
    const [{FaceLandmarker},model]=await Promise.all([import(base()+'vision_bundle.mjs'),get('face_landmarker.json',5011478,onbytes)]);
    return FaceLandmarker.createFromOptions(wasm(),{baseOptions:{modelAssetBuffer:model,delegate:'CPU'},runningMode:'IMAGE',numFaces:6,minFaceDetectionConfidence:.4});
  })().catch(e=>{ lm=null; throw e; });
}
// 写真は IMAGE、撮影中の映像は VIDEO で動かす
export async function faceMode(m){ const d=await detector(); if(mode!==m){ mode=m; await d.setOptions({runningMode:m,numFaces:m==='VIDEO'?2:6}); } return d; }
// 人物と背景を分ける。{data,w,h} を返す
let segNow=null;
// 撮影中の映像用。準備ができていれば、その場で分けて返す。まだなら null
export const personNow=canvas=>segNow?segment(segNow,canvas):null;
export const personLoad=()=>segmenter().then(s=>{ segNow=s; });
export async function person(canvas){ return segment(await segmenter(),canvas); }
function segmenter(){
  return sg??=(async()=>{ const [{ImageSegmenter},model]=await Promise.all([import(base()+'vision_bundle.mjs'),get('selfie_segmenter.json',1)]);
    return ImageSegmenter.createFromOptions(wasm(),{baseOptions:{modelAssetBuffer:model,delegate:'CPU'},runningMode:'IMAGE',outputConfidenceMasks:true,outputCategoryMask:false}); })().catch(e=>{ sg=null; throw e; });
}
function segment(s,canvas){
  const r=s.segment(canvas),m=r.confidenceMasks.at(-1),o={data:m.getAsFloat32Array().slice(),w:m.width,h:m.height}; r.close?.(); return o;
}
