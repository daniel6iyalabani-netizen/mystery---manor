const fs=require('fs');
class V3{constructor(x=0,y=0,z=0){this.x=x;this.y=y;this.z=z}set(x,y,z){this.x=x;this.y=y;this.z=z;return this}copy(o){this.x=o.x;this.y=o.y;this.z=o.z;return this}clone(){return new V3(this.x,this.y,this.z)}lerpVectors(a,b,t){this.x=a.x+(b.x-a.x)*t;this.y=a.y+(b.y-a.y)*t;this.z=a.z+(b.z-a.z)*t;return this}normalize(){const l=Math.hypot(this.x,this.y,this.z)||1;this.x/=l;this.y/=l;this.z/=l;return this}addScaledVector(v,s){this.x+=v.x*s;this.y+=v.y*s;this.z+=v.z*s;return this}setFromPoints(){return this}}
const mockObj=()=>{const o=new Proxy(function(){},{get:(t,k)=>{if(k==='position'||k==='scale')return t._p||(t._p=new V3());if(k==='rotation')return t._r||(t._r={x:0,y:0,z:0,order:'',set(x,y,z){this.x=x;this.y=y;this.z=z}});if(k==='userData')return t._u||(t._u={});if(k==='material')return t._m||(t._m=mockObj());if(k==='children')return [];if(k==='visible')return t._v??true;if(k==='style')return t._s||(t._s={});if(k==='firstChild'||k==='lastChild')return t._c||(t._c=mockObj());if(k==='attributes')return {position:{array:[],needsUpdate:false},uv:{getX:()=>0,getY:()=>0,setXY(){}}};if(k==='shadow')return{mapSize:{set(){}},camera:{}};if(k==='repeat')return{set(){}};if(k==='emissive')return{set(){}};if(k===Symbol.toPrimitive)return()=>0;return o;},set:(t,k,v)=>{t['_'+k]=v;if(k==='userData')t._u=v;if(k==='rotation')t._r=v;if(k==='position')t._p=v;if(k==='visible')t._v=v;return true},apply:()=>o,construct:()=>o});return o;};
const THREE=new Proxy({},{get:(t,k)=>k==='Vector3'?V3:k==='WebGLRenderer'?function(){return{setPixelRatio(){},setSize(){},shadowMap:{},domElement:{addEventListener(){},requestPointerLock(){}},render(){}}}:k==='Clock'?function(){this.getDelta=()=>1/60}:k==='Color'?function(){this.setHSL=()=>this;this.set=()=>this;return this}:function(){return mockObj()}});
const els={};const el=()=>{const o=mockObj();return o};
global.THREE=THREE;
global.document={getElementById:id=>els[id]||(els[id]=Object.assign(mockObj(),{})),createElement:()=>{const o=mockObj();o.getContext=()=>({getImageData:()=>({data:[]}),putImageData(){},fillRect(){},strokeRect(){},createLinearGradient:()=>({addColorStop(){}}),createRadialGradient:()=>({addColorStop(){}}),beginPath(){},arc(){},fill(){},stroke(){},moveTo(){},lineTo(){},bezierCurveTo(){},fillText(){},save(){},restore(){},translate(){},rotate(){},closePath(){}});return o},body:{prepend(){}},addEventListener(){},exitPointerLock(){},pointerLockElement:null};
global.document.body={prepend(){},appendChild(){},classList:{add(){},remove(){},toggle(){},contains(){return false}}};global.matchMedia=()=>({matches:false,addEventListener(){}});global.location={reload(){},href:'',search:'',hostname:'localhost',protocol:'http:'};global.sessionStorage={getItem(){return null},setItem(){}};global.setInterval=()=>0;
global.addEventListener=()=>{};global.innerWidth=1280;global.innerHeight=720;global.devicePixelRatio=1;
let raf=null;global.requestAnimationFrame=f=>{raf=f};
global.performance={now:()=>Date.now()};
// THREE.WebGLRenderer must expose domElement
THREE.WebGLRenderer=function(){return{setPixelRatio(){},setSize(){},shadowMap:{},domElement:{addEventListener(){},requestPointerLock(){}},render(){}}};
global.window=global;

const code=fs.readFileSync(process.argv[2],'utf8');
eval(code);
const mm=window.__mm;
let raf2=raf;const step=()=>{const f=raf;raf=null;f()};
const out={};
for(const mp of mm.MAPS){
  mm.startRound(mp);for(let i=0;i<3;i++)step();
  out[mp.id]={hash:mm.mapHash(),colliders:mm.colliders.map(c=>[+c.x1.toFixed(2),+c.z1.toFixed(2),+c.x2.toFixed(2),+c.z2.toFixed(2),c.tall?1:0]),
   nodes:mm.nodes.map(n=>[+n.x.toFixed(2),+n.z.toFixed(2),(n.nb||n.n||[]).slice()])};
  console.error(mp.id,out[mp.id].colliders.length,out[mp.id].nodes.length,out[mp.id].hash);
}
fs.writeFileSync(process.argv[3],JSON.stringify(out));
process.exit(0);
