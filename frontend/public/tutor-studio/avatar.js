/* A small, self-contained WebGL character rig. Each vertex carries its facial animation group. */
"use strict";
const cast = [
  {name: "Orbit", shell: [0.88,0.93,0.97], trim: [1,.44,.15]},
  {name: "Clover", shell: [.38,.86,.68], trim: [1,.81,.39]},
  {name: "Pixel", shell: [1,.64,.33], trim: [.45,.74,1]}
];
const requested = Number(new URLSearchParams(location.search).get("id"));
const id = Number.isInteger(requested) && cast[requested] ? requested : 0;
const tutor = cast[id];
const portrait = document.getElementById("portrait");
portrait.src = "tutor" + id + ".webp";
portrait.alt = tutor.name;
const canvas = document.getElementById("avatar");
const gl = canvas.getContext("webgl", {alpha:true, antialias:true, premultipliedAlpha:false});
const boardMode = new URLSearchParams(location.search).has("board");
if (boardMode) document.getElementById("reset").hidden = true;
startAvatar();

function startAvatar() {
  const mesh = [];
  const dark = [.11,.17,.22], glass = [.035,.085,.13], led = [.48,1,1];
  const pi = Math.PI;
  const power = (a,b) => Math.sign(a) * Math.pow(Math.abs(a),b);
  function solid(center, scale, color, exponent=1, tilt=0, group=0) {
    const [cx,cy,cz] = center, [sx,sy,sz] = scale;
    const co = Math.cos(tilt), si = Math.sin(tilt);
    function vertex(lat,lon) {
      const ux = Math.cos(lat)*Math.cos(lon), uy = Math.sin(lat), uz = Math.cos(lat)*Math.sin(lon);
      const x = sx*power(ux,exponent), y = sy*power(uy,exponent), z = sz*power(uz,exponent);
      let nx=power(ux,2-exponent)/sx, ny=power(uy,2-exponent)/sy, nz=power(uz,2-exponent)/sz;
      const n=Math.hypot(nx,ny,nz);
      return [cx+co*x-si*y,cy+si*x+co*y,cz+z,(co*nx-si*ny)/n,(si*nx+co*ny)/n,nz/n,...color,group];
    }
    const rows=gl?16:8, cols=gl?28:12;
    for(let j=0;j<rows;j++) {
      const a=pi*(j/rows-.5), b=a+pi/rows;
      for(let k=0;k<cols;k++) {
        const l=2*pi*k/cols, r=l+2*pi/cols;
        const v0=vertex(a,l),v1=vertex(a,r),v2=vertex(b,l),v3=vertex(b,r);
        mesh.push(...v0,...v1,...v2,...v2,...v1,...v3);
      }
    }
  }
  solid([0,-.58,0],[.72,.67,.49],tutor.shell,.56);
  solid([0,-1.12,0],[.61,.13,.43],dark,.48);
  solid([0,-.67,.49],[.21,.13,.036],tutor.trim,.45);
  solid([0,-.67,.527],[.1,.025,.018],led,.6);
  solid([0,-.03,0],[.67,.15,.52],tutor.trim,.5);
  for(const s of [-1,1]) {
    solid([s*.39,-1.43,.08],[.31,.35,.42],tutor.shell,.85,s*.14);
    solid([s*.72,-.42,0],[.26,.26,.28],dark);
    solid([s*.94,s===1?-.23:-.53,0],[.23,.43,.26],tutor.shell,.88,s===1?-1:-.75,s===-1?3:0);
    const x=s*1.19, y=s===1?.03:-.81;
    solid([x,y,0],[.22,.19,.23],tutor.trim,.76,0,s===-1?3:0);
    solid([x+s*.04,y+(s===1?.18:-.17),.03],[.23,.26,.23],tutor.shell,.9,0,s===-1?3:0);
    if(s===-1 && boardMode){
      solid([-1.40,-1.12,.16],[.058,.36,.058],dark,.76,-.73,3);
      solid([-1.62,-1.37,.16],[.04,.11,.04],tutor.trim,.85,-.73,3);
    }
    if(s===1) {
      solid([x-.04,y+.47,.05],[.084,.22,.096],tutor.shell,.9,.18);
      solid([x+.17,y+.45,.05],[.084,.22,.096],tutor.shell,.9,-.26);
    }
  }
  solid([0,.77,0],[1.11,.78,.72],tutor.shell,.48);
  solid([0,.75,.57],[.97,.63,.24],dark,.40);
  solid([0,.75,.75],[.85,.52,.14],glass,.43);
  for(const s of [-1,1]) {
    solid([s*1.08,.78,0],[.19,.52,.52],dark);
    solid([s*1.20,.78,0],[.13,.4,.4],tutor.trim);
    solid([s*.415,.82,.892],[.07,.123,.035],led, .68,0,1);
  }
  solid([0,.53,.889],[.125,.044,.035],led,.75,0,2);
  if(id===0) {
    solid([.56,1.65,0],[.047,.30,.046],dark,.9,-.44);
    solid([.69,1.93,0],[.14,.14,.14],tutor.trim);
  } else if(id===1) {
    for(const s of [-1,1]) {
      solid([s*.52,1.79,0],[.23,.54,.22],tutor.shell,1,-s*.19);
      solid([s*.52,1.82,.15],[.12,.37,.09],tutor.trim,1,-s*.19);
    }
  } else {
    for(const s of [-1,1]) {
      solid([s*.76,1.52,0],[.23,.32,.24],tutor.trim,.58,-s*.54);
    }
  }
  const draw=gl?makeGpuRenderer(mesh):makeCanvasRenderer(mesh);
  if(!draw){canvas.hidden=true;document.getElementById("reset").hidden=true;return}
  const reduce=matchMedia("(prefers-reduced-motion: reduce)");
  let gesture="idle", aim=null, mouthLevel=null, yaw=boardMode?-.2:.25, startX=null, speaking=false, active=true, frame=0, previous=-100;
  canvas.onpointerdown=e=>{startX=e.clientX;canvas.setPointerCapture(e.pointerId)};
  canvas.onpointermove=e=>{if(startX!==null){yaw+=(e.clientX-startX)*.012; startX=e.clientX; schedule()}};
  canvas.onpointercancel=canvas.onpointerup=()=>{startX=null};
  canvas.onkeydown=e=>{
    if(e.key==="ArrowRight"||e.key==="ArrowLeft"){
      e.preventDefault(); yaw+=e.key==="ArrowRight"?.23:-.23; schedule();
    }
  };
  document.getElementById("reset").onclick=()=>{yaw=.25;schedule()};
  window.addEventListener("message",e=>{
    if(e.source!==parent || e.origin!==location.origin)return;
    if(e.data?.type==="board-gesture"){
      gesture=e.data.gesture;
      aim=typeof e.data.aim==="number"&&isFinite(e.data.aim)?e.data.aim:null;
      schedule();
    }
    if(e.data?.type==="tutor-speaking"){
      speaking=e.data.active===true; schedule();
    }
    // Loudness of the narration (0-1), or null when there is no audio to follow.
    if(e.data?.type==="tutor-mouth"){
      mouthLevel=typeof e.data.level==="number"&&isFinite(e.data.level)?Math.min(1,Math.max(0,e.data.level)):null;
      schedule();
    }
  });
  mesh.length=0;
  function schedule(){if(!frame && active && !document.hidden)frame=requestAnimationFrame(render)}
  function render(t){
    frame=0;
    if(t-previous<(gl?32:70) && !reduce.matches){schedule();return}
    previous=t;
    const scale=Math.min(devicePixelRatio,1.6);
    const w=Math.max(1,Math.round(canvas.clientWidth*scale)),h=Math.max(1,Math.round(canvas.clientHeight*scale));
    if(canvas.width!==w||canvas.height!==h){canvas.width=w;canvas.height=h}
    const motion=reduce.matches?0:t*.001;
    // aim: the page's arm angle towards the active board item (0 down, 90 out, 180 up).
    const reach=aim===null?null:-Math.min(2.4,Math.max(.35,aim/98*1.18));
    const arm=gesture==="write"?(reach??-.85)+.10*Math.sin(motion*13):gesture==="point"?(reach??-1.18):-.05;
    const nod=gesture==="nod"?.12*Math.sin(motion*7):0;
    draw(w,h,yaw,motion,speaking && !reduce.matches,arm,.149+nod,mouthLevel);
    portrait.hidden=true;
    if(!reduce.matches)schedule();
  }
  new ResizeObserver(schedule).observe(canvas);
  new IntersectionObserver(entries=>{active=entries[0].isIntersecting;if(active)schedule()}).observe(canvas);
  document.addEventListener("visibilitychange",schedule);
  reduce.addEventListener("change",schedule);
  canvas.addEventListener("webglcontextlost",()=>{canvas.hidden=true;portrait.hidden=false;document.getElementById("reset").hidden=true});
  schedule();
}

function makeGpuRenderer(mesh){
  const vertexSource = `
    attribute vec3 pos, normal, color;
    attribute float group;
    uniform float yaw, bob, aspect, blink, mouth, arm, tilt;
    varying vec3 n, c;
    void main() {
      vec3 p=pos; vec3 norm=normal;
      if(group==3.){
        mat2 rot=mat2(cos(arm),sin(arm),-sin(arm),cos(arm));
        p.xy=vec2(-.72,-.42)+rot*(p.xy-vec2(-.72,-.42)); norm.xy=rot*norm.xy;
      }
      if(group==1.) p.y=.82+(p.y-.82)*blink;
      if(group==2.) p.y=.53+(p.y-.53)*mouth;
      mat3 spin=mat3(cos(yaw),0.,-sin(yaw), 0.,1.,0., sin(yaw),0.,cos(yaw));
      mat3 pitch=mat3(1.,0.,0., 0.,cos(tilt),sin(tilt), 0.,-sin(tilt),cos(tilt));
      vec3 q=pitch*spin*p;
      float fit=min(1.,aspect/.89);
      gl_Position=vec4(q.x*.48*fit/aspect,(q.y-.25+bob)*.48*fit,-q.z*.2,1.);
      n=pitch*spin*norm; c=color;
    }`;
  const fragmentSource = `
    precision mediump float;
    varying vec3 n,c;
    void main(){
      vec3 N=normalize(n), L=normalize(vec3(-.52,.79,.72)), V=vec3(0.,0.,1.);
      float light=max(0.,dot(N,L)), rim=pow(1.-max(0.,dot(N,V)),3.);
      float shine=pow(max(0.,dot(N,normalize(L+V))),46.);
      gl_FragColor=vec4(c*(.64+.39*light)+vec3(.16*shine+.085*rim),1.);
    }`;
  const program=gl.createProgram();
  for(const [kind,source] of [[gl.VERTEX_SHADER,vertexSource],[gl.FRAGMENT_SHADER,fragmentSource]]) {
    const shader=gl.createShader(kind);
    gl.shaderSource(shader,source); gl.compileShader(shader); gl.attachShader(program,shader);
  }
  gl.linkProgram(program);
  if(!gl.getProgramParameter(program,gl.LINK_STATUS)) {
    return null;
  }
  gl.useProgram(program);
  const buffer=gl.createBuffer();
  gl.bindBuffer(gl.ARRAY_BUFFER,buffer);
  gl.bufferData(gl.ARRAY_BUFFER,new Float32Array(mesh),gl.STATIC_DRAW);
  for(const [name,size,offset] of [["pos",3,0],["normal",3,12],["color",3,24],["group",1,36]]) {
    const index=gl.getAttribLocation(program,name);
    gl.enableVertexAttribArray(index); gl.vertexAttribPointer(index,size,gl.FLOAT,false,40,offset);
  }
  const uniforms=Object.fromEntries(["yaw","bob","aspect","blink","mouth","arm","tilt"].map(k=>[k,gl.getUniformLocation(program,k)]));
  gl.enable(gl.DEPTH_TEST);
  const count=mesh.length/10;
  return function draw(w,h,yaw,motion,speaking,arm,tilt,level){
    gl.uniform1f(uniforms.arm,arm);gl.uniform1f(uniforms.tilt,tilt);
    gl.viewport(0,0,w,h);
    gl.clearColor(0,0,0,0);gl.clear(gl.COLOR_BUFFER_BIT|gl.DEPTH_BUFFER_BIT);
    gl.uniform1f(uniforms.yaw,yaw+Math.sin(motion*1.1)*.035);
    gl.uniform1f(uniforms.bob,Math.sin(motion*2)*.045);
    gl.uniform1f(uniforms.aspect,w/h);
    gl.uniform1f(uniforms.blink,1-.88*Math.pow(Math.max(0,Math.sin(motion*1.3)),100));
    gl.uniform1f(uniforms.mouth,!speaking?1:level===null?1.8+1.15*Math.sin(motion*19):1+3.2*level);
    gl.drawArrays(gl.TRIANGLES,0,count);
  };
}

// Project the same mesh into a 2D canvas on devices without WebGL.
function makeCanvasRenderer(mesh) {
  const ctx=canvas.getContext("2d");
  if(!ctx)return null;
  const triangles=[];
  for(let i=0;i<mesh.length;i+=30){
    const points=[0,10,20].map(offset=>mesh.slice(i+offset,i+offset+3));
    triangles.push({points, normal:mesh.slice(i+3,i+6), color:mesh.slice(i+6,i+9), group:mesh[i+9]});
  }
  return function draw(w,h,yaw,time,speaking,arm,tilt,level){
    const ct=Math.cos(tilt), st=Math.sin(tilt);
    yaw+=.035*Math.sin(time*1.1);
    const co=Math.cos(yaw), si=Math.sin(yaw), scale=Math.min(h,w/.89)*.24;
    const bob=.045*Math.sin(time*2), blink=1-.88*Math.pow(Math.max(0,Math.sin(time*1.3)),100);
    const mouth=!speaking?1:level===null?1.8+1.15*Math.sin(time*19):1+3.2*level;
    const visible=[];
    for(const t of triangles){
      let [a,b,c]=t.normal;
      const ac=Math.cos(arm), as=Math.sin(arm);
      if(t.group===3)[a,b]=[ac*a-as*b,as*a+ac*b];
      const nz=-si*a+co*c;
      if(st*b+ct*nz<-.08)continue;
      const nx=co*a+si*c, ny=ct*b-st*nz;
      const intensity=.66+.39*Math.max(0,-.44*nx+.67*ny+.60*nz);
      const fill="rgb("+t.color.map(v=>Math.min(255,Math.round(255*v*intensity))).join(",")+")";
      let depth=0;
      const pts=t.points.map(([x,y,z])=>{
        if(t.group===3){
          const dx=x+.72,dy=y+.42;
          x=-.72+ac*dx-as*dy; y=-.42+as*dx+ac*dy;
        }
        if(t.group===1)y=.82+(y-.82)*blink;
        if(t.group===2)y=.53+(y-.53)*mouth;
        const side=co*x+si*z, front=-si*x+co*z;
        depth+=st*y+ct*front;
        return [w*.5+side*scale,h*.5-(ct*y-st*front-.25+bob)*scale];
      });
      visible.push({pts,depth,fill});
    }
    visible.sort((a,b)=>a.depth-b.depth);
    ctx.clearRect(0,0,w,h);ctx.lineWidth=.65;
    for(const {pts,fill} of visible){
      ctx.beginPath();ctx.moveTo(...pts[0]);ctx.lineTo(...pts[1]);ctx.lineTo(...pts[2]);ctx.closePath();
      ctx.fillStyle=ctx.strokeStyle=fill;ctx.fill();ctx.stroke();
    }
  };
}
