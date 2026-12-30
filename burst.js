// 連続した数コマを重ねて、ざらつき(ノイズ)だけを減らす。
// 1コマ目を基準にし、動いた所やずれた所は重ねないので、輪郭や細部は1コマ目のまま残る
const VS=`#version 300 es
in vec2 p; void main(){ gl_Position=vec4(p,0.,1.); }`;
const MIX=`#version 300 es
precision highp float; precision highp sampler2D; out vec4 o; uniform sampler2D a,b; uniform vec2 size; uniform vec2 c[4]; uniform float s,n;
void main(){ ivec2 q=ivec2(gl_FragCoord.xy), m=ivec2(size)-1; vec2 u=clamp((gl_FragCoord.xy/size-.28)/.44,-.6,1.6);
  ivec2 d=ivec2(round(mix(mix(c[0],c[1],u.x),mix(c[2],c[3],u.x),u.y))), r=q+d;
  if(r.x<1||r.y<1||r.x>=m.x||r.y>=m.y){ o=vec4(0.); return; }
  vec3 e=vec3(0.); for(int y=-1;y<=1;y++)for(int x=-1;x<=1;x++) e+=texelFetch(b,r+ivec2(x,y),0).rgb-texelFetch(a,clamp(q+ivec2(x,y),ivec2(0),m),0).rgb;
  e=abs(e)/9.; float w=1.-smoothstep(2.*s,4.*s,max(e.r,max(e.g,e.b))); o=vec4(texelFetch(b,r,0).rgb,w/(n+1.)); }`;
const OUT=`#version 300 es
precision highp float; precision highp sampler2D; out vec4 o; uniform sampler2D a; uniform vec2 at;
void main(){ o=vec4(texelFetch(a,ivec2(gl_FragCoord.xy+at),0).rgb,1.); }`;

const next=v=>new Promise(r=>{ let done=0; const f=()=>{ if(!done){ done=1; r(); } }; v.requestVideoFrameCallback?v.requestVideoFrameCallback(f):setTimeout(f,40); setTimeout(f,250); });
const gray=(c,x,y,w,h,W,H)=>{ const s=document.createElement('canvas'); s.width=W; s.height=H; const g=s.getContext('2d',{willReadFrequently:true}); g.drawImage(c,x,y,w,h,0,0,W,H); const d=g.getImageData(0,0,W,H).data,o=new Float32Array(W*H); for(let i=0;i<o.length;i++) o[i]=d[i*4]*.3+d[i*4+1]*.59+d[i*4+2]*.11; return {o,W,H}; };
// a の中央が b のどこにあるか。R は探す範囲
function shift(a,b,R){
  const {W,H}=a; let best=1e18,bx=0,by=0,sum=0,cnt=0; const st=W>200?2:1;
  for(let dy=-R;dy<=R;dy++)for(let dx=-R;dx<=R;dx++){ let s=0; for(let y=R;y<H-R&&s<best;y+=st) for(let x=R;x<W-R;x+=st){ const d=a.o[y*W+x]-b.o[(y+dy)*W+x+dx]; s+=d*d; } if(s<best){ best=s; bx=dx; by=dy; } sum+=Math.min(s,1e12); cnt++; }
  return {x:bx,y:by,sure:sum/cnt>best*1.25};
}
// canvas を返す。うまくいかないときは1コマ目をそのまま返す
export async function burst(v,count=6){
  const w=v.videoWidth,h=v.videoHeight,shot=()=>{ const c=document.createElement('canvas'); c.width=w; c.height=h; c.getContext('2d').drawImage(v,0,0,w,h); return c; };
  const ref=shot(); if(w*h>13e6||w*h<1e5) return {canvas:ref,used:1};
  let gl,used=1; const cur=document.createElement('canvas'); cur.width=w; cur.height=h; const cg=cur.getContext('2d');
  try{
    const c=document.createElement('canvas'); gl=c.getContext('webgl2',{antialias:false}); if(!gl||gl.getParameter(gl.MAX_TEXTURE_SIZE)<Math.max(w,h)) return {canvas:ref,used};
    const prog=f=>{ const p=gl.createProgram(); for(const [t,s] of [[gl.VERTEX_SHADER,VS],[gl.FRAGMENT_SHADER,f]]){ const k=gl.createShader(t); gl.shaderSource(k,s); gl.compileShader(k); gl.attachShader(p,k); } gl.bindAttribLocation(p,0,'p'); gl.linkProgram(p); if(!gl.getProgramParameter(p,gl.LINK_STATUS)) throw new Error(gl.getProgramInfoLog(p)||'link'); return p; };
    const M=prog(MIX),O=prog(OUT),u=(p,n)=>gl.getUniformLocation(p,n);
    gl.bindBuffer(gl.ARRAY_BUFFER,gl.createBuffer()); gl.bufferData(gl.ARRAY_BUFFER,new Float32Array([-1,-1,3,-1,-1,3]),gl.STATIC_DRAW); gl.enableVertexAttribArray(0); gl.vertexAttribPointer(0,2,gl.FLOAT,false,0,0);
    const tex=(src,W=w,H=h,deep)=>{ const t=gl.createTexture(); gl.bindTexture(gl.TEXTURE_2D,t); for(const k of [gl.TEXTURE_MIN_FILTER,gl.TEXTURE_MAG_FILTER]) gl.texParameteri(gl.TEXTURE_2D,k,gl.NEAREST); gl.texStorage2D(gl.TEXTURE_2D,1,deep?gl.RGB10_A2:gl.RGBA8,W,H); if(src) gl.texSubImage2D(gl.TEXTURE_2D,0,0,0,gl.RGBA,gl.UNSIGNED_BYTE,src); return t; };
    const A=tex(ref),B=tex(null),S=tex(null,w,h,true),T=1024,Q=tex(null,T,T),fb=gl.createFramebuffer(),into=t=>{ gl.bindFramebuffer(gl.FRAMEBUFFER,fb); gl.framebufferTexture2D(gl.FRAMEBUFFER,gl.COLOR_ATTACHMENT0,gl.TEXTURE_2D,t,0); };
    const bind=(i,t)=>{ gl.activeTexture(gl.TEXTURE0+i); gl.bindTexture(gl.TEXTURE_2D,t); };
    into(S); gl.viewport(0,0,w,h); gl.useProgram(O); bind(0,A); gl.uniform1i(u(O,'a'),0); gl.uniform2f(u(O,'at'),0,0); gl.drawArrays(gl.TRIANGLES,0,3);
    // 位置合わせ。小さい絵でおおまかに、次に元の大きさの4か所で1px単位まで
    const k=200/Math.max(w,h),sw=Math.round(w*k),sh=Math.round(h*k),P=Math.min(192,Math.floor(Math.min(w,h)*.3)),k2=Math.max(1,Math.round(1/k/4)),F=P*k2<Math.min(w,h)*.6?k2:1, small=c=>gray(c,0,0,w,h,sw,sh);
    const spots=[[.28,.28],[.72,.28],[.28,.72],[.72,.72]].map(([x,y])=>[Math.round(w*x-P/2),Math.round(h*y-P/2)]), mid=c=>(X,Y)=>gray(c,(w-P*F)/2+X,(h-P*F)/2+Y,P*F,P*F,P,P);
    const a0=small(ref),a1=mid(ref)(0,0),a2=spots.map(([x,y])=>gray(ref,x,y,P,P,P,P));
    gl.useProgram(M); gl.uniform1i(u(M,'a'),0); gl.uniform1i(u(M,'b'),1); gl.uniform2f(u(M,'size'),w,h);
    const t0=performance.now();
    for(let i=1;i<count&&performance.now()-t0<1500;i++){
      await next(v); if(v.videoWidth!==w||v.videoHeight!==h||!v.srcObject) break; cg.drawImage(v,0,0,w,h);
      const s=shift(a0,small(cur),8); let gx=Math.round(s.x/k),gy=Math.round(s.y/k); if(F>1){ const m=shift(a1,mid(cur)(gx,gy),6); gx+=m.x*F; gy+=m.y*F; }
      const R=Math.max(3,F+2),d=[],dif=[]; let good=0;
      spots.forEach(([x,y],j)=>{ const b=gray(cur,x+gx,y+gy,P,P,P,P),m=shift(a2[j],b,R),ok=m.sure; good+=ok; d.push(ok?[gx+m.x,gy+m.y]:null);
        for(let Y=R+1;Y<P-R-1;Y+=5)for(let X=R+1;X<P-R-1;X+=5){ let e=0; for(let q=-1;q<=1;q++)for(let r=-1;r<=1;r++) e+=b.o[(Y+m.y+q)*P+X+m.x+r]-a2[j].o[(Y+q)*P+X+r]; dif.push(Math.abs(e)/9); } });
      const ok=d.filter(Boolean),mean=ok.length?[0,1].map(j=>ok.reduce((n,e)=>n+e[j],0)/ok.length):[gx,gy], C=d.map(e=>e||mean);
      dif.sort((m,n)=>m-n); const sig=Math.min(9,Math.max(.7,dif[dif.length>>1]*1.48))/255;
      bind(1,B); gl.texSubImage2D(gl.TEXTURE_2D,0,0,0,gl.RGBA,gl.UNSIGNED_BYTE,cur); bind(0,A); into(S); gl.viewport(0,0,w,h); gl.useProgram(M); gl.uniform2fv(u(M,'c'),C.flat()); gl.uniform1f(u(M,'s'),sig); gl.uniform1f(u(M,'n'),i);
      gl.enable(gl.BLEND); gl.blendFunc(gl.SRC_ALPHA,gl.ONE_MINUS_SRC_ALPHA); gl.drawArrays(gl.TRIANGLES,0,3); gl.disable(gl.BLEND); used++;
    }
    if(gl.getError()||gl.isContextLost()) return {canvas:ref,used:1};
    if(used>1){ gl.useProgram(O); bind(0,S); into(Q); const g=ref.getContext('2d');
      for(let y=0;y<h;y+=T)for(let x=0;x<w;x+=T){ const W=Math.min(T,w-x),H=Math.min(T,h-y); gl.viewport(0,0,W,H); gl.uniform2f(u(O,'at'),x,y); gl.drawArrays(gl.TRIANGLES,0,3); const id=new ImageData(W,H); gl.readPixels(0,0,W,H,gl.RGBA,gl.UNSIGNED_BYTE,new Uint8Array(id.data.buffer)); if(gl.isContextLost()) return {canvas:ref,used:1}; g.putImageData(id,x,y); }
    }
    return {canvas:ref,used};
  }catch(e){ console.warn(e); return {canvas:ref,used:1}; }
  finally{ cur.width=cur.height=0; gl?.getExtension('WEBGL_lose_context')?.loseContext(); }
}
