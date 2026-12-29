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

const MAXW = 40, MAXE = 8, MAXF = 5;
const FINAL = `#version 300 es
precision highp float; in vec2 v; out vec4 o;
uniform sampler2D src,small,base,m1,m2,wide;
uniform vec4 region;      // 出力する範囲 (画像px: x,y,w,h)
uniform vec4 srcRect;     // srcテクスチャが持つ範囲 (画像px)
uniform vec2 img; uniform float flip, original;
uniform vec3 lens; uniform vec2 focus; // レンズ補正, 遠近感補正, 余白を消す拡大率 / 遠近感の中心
uniform int nw,ne,nf;
uniform vec4 wp[${MAXW}]; uniform vec2 wm[${MAXW}]; uniform vec4 we[${MAXE}];
uniform vec4 faces[${MAXF}]; uniform vec3 tone[${MAXF}];
uniform float smooth_,keep,white,even_,under,eye,lip,cheek,expo,contrast,sat,warm,sharp,glow,pore,gloss;
uniform vec3 lipC,cheekC;
uniform vec4 fgain; uniform vec4 fmix; uniform float famt; // rgbゲイン+黒浮き / 彩度,コントラスト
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
void main(){
  vec2 f=vec2(v.x,flip>.5?1.-v.y:v.y);
  vec2 p=region.xy+f*region.zw;
  if(p.x<0.||p.y<0.||p.x>img.x||p.y>img.y){o=vec4(0.);return;}
  vec2 q=p;
  if(original<.5){
    vec2 C=img*.5, d=(p-C)/lens.z; p=C+d*(1.+lens.x*dot(d,d)/dot(C,C)); // SELFIE_CORRECTOR の warp() と同じ式
    vec2 e0=p-focus, ed=1.-abs(p-C)/C; float sg=min(img.x,img.y)*.32;
    p+=e0*lens.y*exp(-dot(e0,e0)/(2.*sg*sg))*clamp(min(ed.x,ed.y),0.,1.); q=p;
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
  c-=skin*smooth_*mid;
  c-=skin*smooth_*(1.-keep)*fine;
  // 毛穴: 小さくて暗い点を中心に埋める。明るい側の質感は多めに残し、輪郭やしわのような強い線は避ける
  float pd=skin*pore*(1.-smoothstep(.1,.22,abs(lum(c-b))));
  c-=pd*(min(fine,0.)*.9+max(fine,0.)*.45)*(1.-smooth_*(1.-keep));
  c-=pd*(min(mid,0.)*.9+max(mid,0.)*.4)*(1.-smooth_);
  // 頬やおでこの広いムラをならし、もともと光が当たっている所にだけツヤを足す
  vec3 wd=b-texture(wide,u).rgb; float hl=clamp(lum(wd),0.,.12);
  c-=skin*even_*.45*mix(vec3(lum(wd)),wd,.4);
  c+=skin*gloss*hl*1.5*(1.-c);
  vec2 dc=chroma(b)-chroma(t); float red=max(dc.x-.012,0.)*skin*even_*.8;
  c+=vec3(-red,red*.45,0.);
  float dark=clamp(lum(t)-lum(b),0.,.22);
  c+=k.r*(1.-min(1.,a.g*1.5))*under*dark*.75*t/max(.2,lum(t));
  // もともと明るい肌や明るい部分ほど弱めて、白飛びを防ぐ
  float w=skin*white*mix(.15,1.,clamp((.84-lum(t))/.26,0.,1.))*(1.-.8*smoothstep(.7,.95,lum(b))); vec3 up=1.-pow(max(1.-c,0.),vec3(1.+.55*w)); up=mix(up,vec3(lum(up)),.12*w); up.b+=.012*w; c=up;
  float pale=1.-smoothstep(.08,.2,chroma(t).x); c+=skin*glow*(.4+1.1*pale)*mix(vec3(.13,.0,.035),vec3(.17,.045,.0),pale)*(1.-c);
  c+=k.b*eye*(fine*.9+c*(1.-c)*.35);
  c=mix(c,lipC*(.3+1.15*lum(c)),a.b*lip*.6);
  c=mix(c,c*mix(vec3(1.),cheekC,.6)+.02,k.g*cheek*skin);
  c+=sharp*1.1*fine*(1.-skin*.9)*smoothstep(.006,.03,abs(lum(fine))); // 目、眉、髪だけ。ざらつきは強めない
  c=expo>0.?1.-pow(max(1.-c,0.),vec3(exp2(expo))):c*exp2(expo); c+=vec3(.06,.008,-.06)*warm;
  c=clamp(c,0.,1.); vec3 S=c*c*(3.-2.*c); c=contrast>=0.?mix(c,S,contrast):mix(c,vec3(.5),-contrast*.4);
  c=mix(vec3(lum(c)),c,1.+sat);
  vec3 g=c*fgain.rgb; g=mix(g,g*g*(3.-2.*g),fmix.y); g=fgain.a+g*(1.-fgain.a); g=mix(vec3(lum(g)),g,fmix.x); c=mix(c,g,famt);
  o=vec4(clamp(c,0.,1.),1.);
}`;

const OVAL=[10,338,297,332,284,251,389,356,454,323,361,288,397,365,379,378,400,377,152,148,176,149,150,136,172,58,132,93,234,127,162,21,54,103,67,109];
const EYES=[[33,7,163,144,145,153,154,155,133,173,157,158,159,160,161,246],[263,249,390,373,374,380,381,382,362,398,384,385,386,387,388,466]];
const BROWS=[[70,63,105,66,107,55,65,52,53,46],[300,293,334,296,336,285,295,282,283,276]];
const LIPO=[61,146,91,181,84,17,314,405,321,375,291,409,270,269,267,0,37,39,40,185];
const LIPI=[78,95,88,178,87,14,317,402,318,324,308,415,310,311,312,13,82,81,80,191];
const UNDER=[[33,7,163,144,145,153,154,155,133,244,233,232,231,230,229,228,31,226],[263,249,390,373,374,380,381,382,362,464,453,452,451,450,449,448,261,446]];
const JAW=[[132,172,136,150],[361,397,365,379]];

export const FILTERS={
  none:{name:'なし',g:[1,1,1,0],m:[1,0]},
  sakura:{name:'さくら',g:[1.05,.99,1.03,.03],m:[1.02,0]},
  asa:{name:'朝の光',g:[1.07,1.03,.95,.02],m:[1.05,.1]},
  sora:{name:'青空',g:[.97,1.01,1.07,.01],m:[1.04,.15]},
  film:{name:'フィルム',g:[1.02,.98,.91,.07],m:[.82,.3]},
  mono:{name:'モノクロ',g:[1,1,1,.02],m:[0,.3]},
};

export const canP3=()=>{ try{ return matchMedia('(color-gamut: p3)').matches && 'drawingBufferColorSpace' in WebGL2RenderingContext.prototype && 'unpackColorSpace' in WebGL2RenderingContext.prototype &&
  document.createElement('canvas').getContext('2d',{colorSpace:'display-p3'}).getContextAttributes().colorSpace==='display-p3'; }catch{ return false; } };

export class Engine{
  constructor(canvas){
    this.canvas=canvas; this.space=canP3()?'display-p3':'srgb';
    canvas.addEventListener('webglcontextlost',e=>e.preventDefault());
    canvas.addEventListener('webglcontextrestored',()=>{ this.init(); if(this.img){ this.load(this.img,this.w,this.h); this.setFaces(this.faces); this.onrestore?.(); } });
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
    this.pBlur=this.prog(BLUR); this.pBi=this.prog(BILATERAL); this.pFin=this.prog(FINAL);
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
  // 名前つきテクスチャを作り直す。src は canvas か {w,h}
  put(name,src,half=false){
    const gl=this.gl; if(this.tex[name]) gl.deleteTexture(this.tex[name].t);
    const t=gl.createTexture(); gl.bindTexture(gl.TEXTURE_2D,t);
    if(src.getContext) gl.texImage2D(gl.TEXTURE_2D,0,gl.RGBA8,gl.RGBA,gl.UNSIGNED_BYTE,src);
    else if(half) gl.texImage2D(gl.TEXTURE_2D,0,gl.RGBA16F,src.w,src.h,0,gl.RGBA,gl.HALF_FLOAT,null);
    else gl.texImage2D(gl.TEXTURE_2D,0,gl.RGBA8,src.w,src.h,0,gl.RGBA,gl.UNSIGNED_BYTE,null);
    for(const [k,v] of [[gl.TEXTURE_MIN_FILTER,gl.LINEAR],[gl.TEXTURE_MAG_FILTER,gl.LINEAR],[gl.TEXTURE_WRAP_S,gl.CLAMP_TO_EDGE],[gl.TEXTURE_WRAP_T,gl.CLAMP_TO_EDGE]]) gl.texParameteri(gl.TEXTURE_2D,k,v);
    return this.tex[name]={t,w:src.w??src.width,h:src.h??src.height};
  }
  drop(...names){ for(const n of names) if(this.tex[n]){ this.gl.deleteTexture(this.tex[n].t); delete this.tex[n]; } }
  pass(prog,from,to,dx,dy){
    const gl=this.gl,o=this.tex[to]; gl.bindFramebuffer(gl.FRAMEBUFFER,this.fbo);
    gl.framebufferTexture2D(gl.FRAMEBUFFER,gl.COLOR_ATTACHMENT0,gl.TEXTURE_2D,o.t,0);
    gl.viewport(0,0,o.w,o.h); gl.useProgram(prog.p); gl.activeTexture(gl.TEXTURE0); gl.bindTexture(gl.TEXTURE_2D,this.tex[from].t);
    gl.uniform1i(prog.u('t'),0); gl.uniform2f(prog.u('d'),dx,dy); gl.drawArrays(gl.TRIANGLES,0,3);
  }
  crop(x,y,w,h,ow,oh){
    const c=document.createElement('canvas'); c.width=ow; c.height=oh;
    const g=c.getContext('2d',{colorSpace:this.space}); g.imageSmoothingQuality='high';
    g.drawImage(this.img,x*this.nx,y*this.ny,w*this.nx,h*this.ny,0,0,ow,oh); return c;
  }
  load(img,w,h){
    this.img=img; this.w=w; this.h=h; this.nx=img.naturalWidth/w; this.ny=img.naturalHeight/h; this.faces=[];
    const L=Math.max(w,h), k=Math.min(1,1600/L);
    this.work=this.crop(0,0,w,h,Math.round(w*k),Math.round(h*k));
    this.put('view',this.work); this.setFaces([]);
  }
  // lms: FaceLandmarker の faceLandmarks (0..1)
  setFaces(lms){
    this.faces=lms; const {w,h,work}=this, W=work.width,H=work.height, L=Math.max(w,h);
    const F=this.geo=lms.slice(0,MAXF).map(l=>{
      const P=i=>[l[i].x*w,l[i].y*h], d=(a,b)=>Math.hypot(P(a)[0]-P(b)[0],P(a)[1]-P(b)[1]);
      const xs=OVAL.map(i=>P(i)[0]),ys=OVAL.map(i=>P(i)[1]);
      const x0=Math.min(...xs),x1=Math.max(...xs),y0=Math.min(...ys),y1=Math.max(...ys);
      const size=Math.max(d(234,454),d(10,152)*.72);
      return {P,d,size,box:[(x0+x1)/2,(y0+y1)/2,(x1-x0)/2,(y1-y0)/2]};
    });
    const size=F.length?F.map(f=>f.size).sort((a,b)=>a-b)[F.length>>1]:L*.3; this.size=size;
    // 肌色の基準
    const px=work.getContext('2d',{colorSpace:this.space}).getImageData(0,0,W,H,{colorSpace:this.space}).data;
    for(const f of F){
      const r=Math.max(1,Math.round(f.size*W/w*.03)), v=[[],[],[]];
      for(const i of [50,280,205,425,151,101,330]){ const [cx,cy]=f.P(i).map((n,j)=>Math.round(j?n*H/h:n*W/w));
        for(let y=cy-r;y<=cy+r;y+=Math.ceil(r/4))for(let x=cx-r;x<=cx+r;x+=Math.ceil(r/4)) if(x>=0&&y>=0&&x<W&&y<H) for(let c=0;c<3;c++) v[c].push(px[(y*W+x)*4+c]/255); }
      f.tone=v.map(a=>a.length?a.sort((m,n)=>m-n)[Math.floor(a.length*.55)]:.65);
    }
    // 写真を明るくする余地 (0..1.8)。肌がもう明るければ 0 に近い
    const T=F.length?F[0].tone:null; this.room=T?Math.min(1.8,Math.max(0,(.84-(T[0]*.299+T[1]*.587+T[2]*.114))/.26)):.5;
    this.masks(F,size);
    const S={w:W,h:H}, k=W/w, r1=Math.max(1.2,size*k*.009), r2=Math.max(3,size*k*.05), px1=[1/W,1/H];
    for(const n of ['tmp','small','base']) this.put(n,S,this.half);
    this.pass(this.pBlur,'view','tmp',r1*px1[0],0); this.pass(this.pBlur,'tmp','small',0,r1*px1[1]);
    this.pass(this.pBi,'small','tmp',r2*px1[0],0); this.pass(this.pBi,'tmp','base',0,r2*px1[1]);
    this.pass(this.pBi,'base','tmp',r2*.6*px1[0],0); this.pass(this.pBi,'tmp','base',0,r2*.6*px1[1]);
    this.drop('tmp');
    const q=.25,Q={w:Math.max(1,Math.round(W*q)),h:Math.max(1,Math.round(H*q))},r3=size*k*.17;
    this.put('wt',Q,this.half); this.put('wide',Q,this.half);
    this.pass(this.pBi,'base','wt',r3/W,0); this.pass(this.pBi,'wt','wide',0,r3/H); this.drop('wt');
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
    const r=size*k*.014;
    for(const [n,c,m] of [['m1',a,1],['m2',b,.8]]){ this.put(n,c); this.put('mt',{w:W,h:H}); this.pass(this.pBlur,n,'mt',r*m/W,0); this.put(n,{w:W,h:H}); this.pass(this.pBlur,'mt',n,0,r*m/H); }
    this.drop('mt');
  }
  warps(s){
    const p=[],m=[],e=[]; let max=0;
    for(const f of this.geo.slice(0,4)){
      const mid=f.P(1), ax=f.P(10), bx=f.P(152), L=Math.hypot(bx[0]-ax[0],bx[1]-ax[1])||1, n=[(bx[1]-ax[1])/L,-(bx[0]-ax[0])/L];
      const push=(i,R,amt)=>{ const q=f.P(i), t=(q[0]-mid[0])*n[0]+(q[1]-mid[1])*n[1], g=-Math.sign(t)*amt*f.size; p.push(...q,R*f.size,0); m.push(n[0]*g,n[1]*g); max=Math.max(max,Math.abs(g)); };
      if(s.slim) for(const side of JAW) for(const i of side) push(i,.34,s.slim*.06);
      if(s.nose) for(const i of [129,358]) push(i,.13,s.nose*.03);
      if(s.big) for(const E of EYES){ const a=f.P(E[0]),b=f.P(E[8]),R=Math.hypot(a[0]-b[0],a[1]-b[1])*.95; e.push((a[0]+b[0])/2,(a[1]+b[1])/2,R,s.big*.2); max=Math.max(max,R*.08*s.big+1); }
    }
    return {p,m,e,max:max*1.05+4};
  }
  // 以前のアプリ SELFIE_CORRECTOR の crop()。補正で出る余白が消える拡大率
  lens(s){
    const k=s.k,p=s.p,b=z=>(1+Math.max(0,k)/(z*z))*(1+Math.max(0,p))/z; let lo=1,hi=2;
    if(!k&&!p) hi=1; else for(let i=0;i<30;i++){ const m=(lo+hi)/2; if(b(m)>1) lo=m; else hi=m; }
    const g=this.geo.slice().sort((a,b)=>b.size-a.size)[0]; return {k,p,z:hi,f:g?g.P(1):[this.w*.5,this.h*.45]};
  }
  // 出力の範囲を描くのに要る元画像の範囲
  need(s,r){
    const L=this.lens(s),m=this.warps(s).max,cx=this.w/2,cy=this.h/2,R=cx*cx+cy*cy,sg=Math.min(this.w,this.h)*.32; let x0=1e9,y0=1e9,x1=-1e9,y1=-1e9;
    for(let i=0;i<=12;i++)for(let j=0;j<=12;j++){ const dx=(r[0]+r[2]*i/12-cx)/L.z,dy=(r[1]+r[3]*j/12-cy)/L.z,f=1+L.k*(dx*dx+dy*dy)/R; let u=cx+dx*f,v=cy+dy*f; const fx=u-L.f[0],fy=v-L.f[1],
      g=L.p*Math.exp(-(fx*fx+fy*fy)/(2*sg*sg))*Math.max(0,Math.min(1,1-Math.abs(u-cx)/cx,1-Math.abs(v-cy)/cy)); u+=fx*g; v+=fy*g; x0=Math.min(x0,u); x1=Math.max(x1,u); y0=Math.min(y0,v); y1=Math.max(y1,v); }
    const e=m+(L.z>1?Math.max(r[2],r[3])*.02:0), X=Math.max(0,Math.floor(x0-e)),Y=Math.max(0,Math.floor(y0-e)); return [X,Y,Math.min(this.w,Math.ceil(x1+e))-X,Math.min(this.h,Math.ceil(y1+e))-Y];
  }
  // region を target(null=画面) に描く。tex はその範囲をふくむソース
  draw(s,region,view,tex,rect,original=false,flip=true){
    const gl=this.gl,P=this.pFin,u=P.u; gl.viewport(...view); gl.useProgram(P.p);
    [tex,'small','base','m1','m2','wide'].forEach((n,i)=>{ gl.activeTexture(gl.TEXTURE0+i); gl.bindTexture(gl.TEXTURE_2D,this.tex[n].t); gl.uniform1i(u(['src','small','base','m1','m2','wide'][i]),i); });
    const N=this.lens(s); gl.uniform3f(u('lens'),N.k,N.p,N.z); gl.uniform2f(u('focus'),...N.f);
    const W=this.warps(s), f=(n,x)=>gl.uniform1f(u(n),x);
    gl.uniform4f(u('region'),...region); gl.uniform4f(u('srcRect'),...rect); gl.uniform2f(u('img'),this.w,this.h);
    f('flip',flip?1:0); f('original',original?1:0);
    gl.uniform1i(u('nw'),W.p.length/4); gl.uniform1i(u('ne'),W.e.length/4); gl.uniform1i(u('nf'),this.geo.length);
    if(W.p.length){ gl.uniform4fv(u('wp'),W.p); gl.uniform2fv(u('wm'),W.m); }
    if(W.e.length) gl.uniform4fv(u('we'),W.e);
    if(this.geo.length){ gl.uniform4fv(u('faces'),this.geo.flatMap(g=>g.box)); gl.uniform3fv(u('tone'),this.geo.flatMap(g=>g.tone)); }
    f('smooth_',s.smooth); f('keep',s.keep); f('white',s.white); f('even_',s.even); f('under',s.under); f('eye',s.eye); f('lip',s.lip); f('cheek',s.cheek);
    f('expo',s.expo*.8); f('contrast',s.contrast*.6); f('sat',s.sat*.6); f('warm',s.warm); f('sharp',s.sharp); f('glow',s.glow); f('pore',s.pore); f('gloss',s.gloss);
    const rgb=h=>[1,3,5].map(i=>parseInt(h.slice(i,i+2),16)/255);
    gl.uniform3f(u('lipC'),...rgb(s.lipColor)); gl.uniform3f(u('cheekC'),1,.62,.62);
    const F=FILTERS[s.filter]||FILTERS.none; gl.uniform4f(u('fgain'),...F.g); gl.uniform4f(u('fmix'),...F.m,0,0); f('famt',s.filter==='none'?0:s.famt);
    gl.drawArrays(gl.TRIANGLES,0,3);
  }
  // 拡大表示用に、見えている範囲だけ元の画素を読み込む
  detail(region,s,limit=2600){
    const a=this.need(s,region),b=[Math.max(0,region[0]),Math.max(0,region[1]),Math.min(this.w,region[0]+region[2]),Math.min(this.h,region[1]+region[3])]; // 加工前の表示にも使うので両方を含める
    const x=Math.floor(Math.min(a[0],b[0])),y=Math.floor(Math.min(a[1],b[1])),w=Math.ceil(Math.max(a[0]+a[2],b[2]))-x,h=Math.ceil(Math.max(a[1]+a[3],b[3]))-y;
    if(w<1||h<1) return null; const k=Math.min(1,limit/Math.max(w,h));
    this.put('detail',this.crop(x,y,w,h,Math.max(1,Math.round(w*k)),Math.max(1,Math.round(h*k)))); return [x,y,w,h];
  }
  screen(s,region,original,rect){
    const gl=this.gl; gl.bindFramebuffer(gl.FRAMEBUFFER,null);
    this.draw(s,region,[0,0,this.canvas.width,this.canvas.height],rect?'detail':'view',rect||[0,0,this.w,this.h],original);
  }
  // 顔のまわりの小さな見本
  thumb(s,w,h,c=document.createElement('canvas')){
    const gl=this.gl,g=this.geo.slice().sort((a,b)=>b.size-a.size)[0]; let H=g?Math.min(this.h,g.box[3]*2*1.5):this.h,W=H*w/h; if(W>this.w){ W=this.w; H=W*h/w; }
    const x=Math.min(this.w-W,Math.max(0,(g?g.box[0]:this.w/2)-W/2)),y=Math.min(this.h-H,Math.max(0,(g?g.box[1]-g.box[3]*.12:this.h/2)-H/2));
    this.put('out',{w,h}); gl.bindFramebuffer(gl.FRAMEBUFFER,this.fbo); gl.framebufferTexture2D(gl.FRAMEBUFFER,gl.COLOR_ATTACHMENT0,gl.TEXTURE_2D,this.tex.out.t,0);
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
    const gl=this.gl,T=1024,cols=Math.ceil(out.width/T),rows=Math.ceil(out.height/T);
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
let lm;
export function detector(onbytes){
  return lm??=(async()=>{
    const base=new URL('./vendor/',document.baseURI).href;
    const get=async(f,total)=>{ const r=await fetch(base+f); if(!r.ok) throw new Error(f+r.status); const rd=r.body.getReader(),parts=[]; let n=0; for(;;){ const {done,value}=await rd.read(); if(done) break; parts.push(value); n+=value.length; onbytes?.(n/total); } return new Uint8Array(await new Blob(parts).arrayBuffer()); };
    const [{FaceLandmarker},model]=await Promise.all([import(base+'vision_bundle.mjs'),get('face_landmarker.json',5011478).then(u=>Uint8Array.from(atob(JSON.parse(new TextDecoder().decode(u)).base64),c=>c.charCodeAt(0)))]);
    return FaceLandmarker.createFromOptions({wasmLoaderPath:base+'vision_wasm_internal.js',wasmBinaryPath:base+'vision_wasm_internal.wasm'},
      {baseOptions:{modelAssetBuffer:model,delegate:'CPU'},runningMode:'IMAGE',numFaces:5,minFaceDetectionConfidence:.4});
  })().catch(e=>{ lm=null; throw e; });
}
