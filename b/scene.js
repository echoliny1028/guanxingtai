import * as T from 'three'
import {GLTFLoader} from './lib/loaders/GLTFLoader.js'
const canvas=document.querySelector('canvas'), load=document.querySelector('#load')
const renderer=new T.WebGLRenderer({canvas,antialias:true,powerPreference:'high-performance',alpha:false})
renderer.shadowMap.enabled=true
renderer.shadowMap.type=T.PCFShadowMap
renderer.shadowMap.autoUpdate=false
renderer.toneMapping=T.AgXToneMapping
renderer.toneMappingExposure=1.24
renderer.outputColorSpace=T.SRGBColorSpace
const world=new T.Scene(),eye=new T.PerspectiveCamera(36,16/9,.16,940)
const DEG=Math.PI/180,TAU=2*Math.PI,clamp=T.MathUtils.clamp,lerp=T.MathUtils.lerp
const {sin,cos,exp,max,min}=Math, V=T.Vector3
const clock={value:0}
world.background=new T.Color(0x173047)
world.fog=new T.FogExp2(0x37688e,.00202)
function layout(){
 const w=canvas.clientWidth,h=canvas.clientHeight
 eye.aspect=w/h
 eye.fov=2*Math.atan(18/30.8/Math.min(1.83,eye.aspect))/DEG
 eye.updateProjectionMatrix()
 renderer.setPixelRatio(Math.min(devicePixelRatio,2,Math.sqrt(2640000/(w*h))))
 renderer.setSize(w,h,false)
}
layout()
addEventListener('resize',layout)
const actors=[],ghosts=[],veils=[],clouds=[],batches=new Map(),solids=new Set(),drives=[],sparks={GLOW:[],STAR:[]},arm={},rays=[],fx=[]
let sky,farLayer
// 模型、所有层的 UV 和位置都从同一份 Blender 场景导出。
const loader=new GLTFLoader()
const onError=e=>{load.querySelector("small").textContent='请从本机服务打开页面并检查资源文件';console.error(e)}
const gltf=await loader.loadAsync('./assets/scene.glb?rev=1',e=>{
  if(e.total)load.querySelector('small').textContent=e.loaded<e.total?'载入山景  '+Math.floor(100*e.loaded/e.total)+'%':'调整月光'
}).catch(e=>{onError(e);throw e})
const stage=gltf.scene
world.add(stage);stage.updateMatrixWorld(true)
function unlit(o,p={}){
 const old=o.material
 const m=new T.MeshBasicMaterial({map:old.map,side:T.DoubleSide,...p})
 m.name=old.name;o.material=m
 return m
}
function palette(m,saturation,amount=1){
 m.onBeforeCompile=sh=>{
   sh.fragmentShader=sh.fragmentShader.replace('#include <map_fragment>',`
   #include <map_fragment>
   diffuseColor.rgb=mix(vec3(dot(diffuseColor.rgb,vec3(.26,.63,.11))),diffuseColor.rgb,${saturation.toFixed(3)})*${amount.toFixed(3)};
   `)
 }
 m.customProgramCacheKey=()=>m.name+saturation+'-'+amount
}

// 取世界位置计算峰间的空气透视。高度主导山脚，水平距离主导远峰，不能跟着镜头移动。
function ridge(m){
 m.alphaToCoverage=true
 m.onBeforeCompile=sh=>{
   sh.uniforms.uTime=clock
   sh.uniforms.strata={value:stoneScan}
   sh.vertexShader='varying vec3 ridgePos;\n'+sh.vertexShader.replace('#include <project_vertex>',`
     vec4 rp = vec4(transformed,1.);
     #ifdef USE_INSTANCING
      rp = instanceMatrix*rp;
     #endif
     ridgePos = (modelMatrix*rp).xyz;
     #include <project_vertex>
   `)
   sh.fragmentShader='uniform sampler2D strata; varying vec3 ridgePos; uniform float uTime;\n'+sh.fragmentShader.replace('#include <opaque_fragment>',`
    vec2 xz=ridgePos.xz;
    float range=length(xz);
    float east=smoothstep(-.9,.8,dot(normalize(xz),vec2(-.44,-.89)));
    float aerial=smoothstep(22.,148.,range);
    float low=-ridgePos.y+sin(.137*xz.x+.17*uTime)*2.4+cos(.225*xz.y-.139*uTime)*1.65;
    float valley=smoothstep(2.,21.,low);
    float factor=clamp(.38*aerial+.75*valley+.013,0.,.956);
    vec3 mist=mix(vec3(.011,.035,.08),vec3(.077,.206,.364),.63*east+.29*aerial);
    vec3 channel=texture2D(strata,vec2(.131*xz.x+.046*xz.y,.144*ridgePos.y+.069*xz.y)).rgb;
    outgoingLight*=mix(vec3(.67),vec3(1.46),smoothstep(.034,.245,channel.g));
    outgoingLight=mix(outgoingLight,mist,factor);
    #include <opaque_fragment>
    gl_FragColor.a *= 1.0-smoothstep(13.0,24.0,low);
   `)
 }
 m.customProgramCacheKey=()=> '山脚'
}
function wind(m,kind){
 const prev=m.onBeforeCompile
 m.onBeforeCompile=sh=>{
    prev(sh)
    sh.uniforms.uTime=clock
    sh.vertexShader='uniform float uTime;\n'+sh.vertexShader.replace('#include <begin_vertex>',`
     #include <begin_vertex>
     float t=uTime;
     `+kind)
 }
 m.customProgramCacheKey=()=>m.name+'-wind'
}
function fade(m,code){
 const prev=m.onBeforeCompile
 m.onBeforeCompile=sh=>{
    prev(sh)
    sh.uniforms.uTime=clock
    sh.fragmentShader='uniform float uTime;\n'+sh.fragmentShader.replace('#include <alphatest_fragment>',code+'\n#include <alphatest_fragment>')
 }
 m.customProgramCacheKey=()=>m.name+code
}
function animateFilm(o,tag){
 const h=o.position.clone()
 if(sparks[tag]){sparks[tag].push(o);return}
 const idx=Number(tag.at(-1))
 const wave=tag.slice(0,-1)
 let f
 if(wave==='SMOKE'||tag==='FALL'||tag==='METEOR'){
    f=unlit(o,{fog:false,depthWrite:false,transparent:true,blending:T.AdditiveBlending})
    f.forceSinglePass=true;o.renderOrder=7
    if(wave==='SMOKE'){
      // 用炉盖位置作为烟的固定根，随高度增加风偏量。衰减到零后才到纹理边界。
      f=o.material=new T.ShaderMaterial({
        uniforms:{atlas:{value:f.map},tick:clock,seed:{value:idx*2.094395}},
        side:T.DoubleSide,transparent:true,depthWrite:false,blending:T.AdditiveBlending,
        vertexShader:`
         uniform float tick,seed;
         varying vec2 v;
         void main(){
           float h=clamp(position.y/2.38,0.,1.);
           float w=position.x/(.38+1.47*h);
           v=vec2(w,h);
           vec3 p=position;
           p.x+=h*(.32+.16*sin(1.53*tick-7.09*h+seed*.52))+.29*h*h;
           gl_Position=projectionMatrix*modelViewMatrix*vec4(p,1.);
         }`,
        fragmentShader:`
          varying vec2 v;
          uniform sampler2D atlas;
          uniform float tick,seed;
          void main(){
            float h=v.y;
            float x=v.x+.04*sin(14.*h-tick*1.94+seed)*h;
            float width=.072+.09*h;
            float thin=exp(-(x*x)/(width*width));
            float mask=texture2D(atlas,vec2(.11+h*.78,.49+x*.74)).g;
            float a=(.159+.39*mask)*thin;
            a*=smoothstep(.018,.083,h)*(1.-smoothstep(.32,.97,h));
            a*=.84+.16*sin(15.*h-2.3*tick+seed);
            gl_FragColor=vec4(.52,.69,.79,a);
          }`
      })
      f.forceSinglePass=true
      drives.push(t=>{
         o.position.copy(h);o.position.y+=.059
         o.rotation.set(0,Math.atan2(eye.position.x-h.x,eye.position.z-h.z),0)
         o.scale.set(.87+.1*sin(t+idx),.81+.104*cos(t*1.24+idx*2),1)
      })
    }else if(tag==='FALL'){
      f.color.setRGB(.62,1.06,1.32);f.opacity=.55
      fade(f,'diffuseColor.a*=smoothstep(.03,.39,vMapUv.x)*(1.-smoothstep(.88,1.,vMapUv.x))*(.69+.31*sin(103.*vMapUv.x+42.*vMapUv.y+uTime*9.6));')
      wind(f,'transformed.x+=.23*sin(t*3.+position.y*.84+position.x);')
    }else{
      f.color.setRGB(1.3,1.97,2.8);o.rotation.z=-.43
      drives.push(t=>{let k=(t+5.06)%19.7/1.95;o.visible=k<1;if(o.visible){o.position.x=-112+182*k;o.position.y=-46-52*k;f.opacity=sin(k*Math.PI)**2}})
    }
 }else if(wave==='LEAF'){
    f=o.material=o.material.clone();f.side=T.DoubleSide;f.color.setRGB(8,.62,.11);f.transparent=true;f.depthWrite=false;o.renderOrder=6
    drives.push(t=>{
      const k=(t/17+idx*.137)%1
      o.position.set(h.x-2.28*min(1,k/.79)+.44*sin(16*k+idx)*max(0,1-1.27*k),lerp(h.y,-1.032,min(1,k/.79))+.17*sin(22*k)*max(0,1-1.27*k),h.z+.12+.31*sin(17*k+idx)*max(0,1-1.27*k))
      const k1=min(.79,k);o.rotation.set(1.9*k1+idx,17*k1,idx+k1*8)
      f.opacity=min(1,k*11,(1-k)*8)
    })
 }else if(tag.startsWith('BIRD')){
    const j=Number(tag.at(-2))
    const mat=new T.MeshBasicMaterial({color:0x0a1e2b,side:T.DoubleSide})
    o.material=mat
    drives.push(t=>{
        const a=TAU*t/73-j*.032
        o.position.set((h.z+4)*sin(a),(h.y-3)*.3+6.2+2.1*sin(a*3)+.4*sin(2.7*t+j), (h.z+4)*cos(a))
        o.rotation.order='YXZ';o.rotation.y=a+Math.PI;o.rotation.x=(idx?1:-1)*(.36*sin(4.6*t+.46*j)+.09)*(.52+.48*cos(.82*t+j))
        o.scale.setScalar(.48)
    })
 }else{
   const fire=tag.startsWith('FIRE')||tag.startsWith('TORCH')
   f=new T.MeshBasicMaterial({color:fire?0xff9638:0x82daff,transparent:true,side:T.DoubleSide})
   o.material=f
   drives.push(t=>{
     if(fire){
        const k=flicker(t,idx);f.color.setRGB(4.72*k,1.12*k,.217*k);o.scale.set(.98,k,1)
        o.rotation.z=.093*sin(6.5*t+idx)
     }else{
        const k=(t*1.35+.51*idx)%1
        if(wave==='DROP'){o.position.y=h.y-k*k*.307;o.scale.y=1+.31*k;f.opacity=sin(Math.PI*k)**.45}
        else{o.scale.setScalar(.26+1.43*k);f.opacity=.58*(1-k)}
     }
   })
 }
 fx.push(o)
}
function flicker(t,i){return .97+.078*sin(6.38*t+i)+.048*sin(9.1*t+2.4*i)+.025*sin(17.46*t+i)}
let stoneScan
function foundationFog(m){
  // 让石墩的下半部和山脚一样隐入雾层，避免在山体渐隐后露出光秃的柱脚。
  m.alphaToCoverage=true
  m.customProgramCacheKey=()=>'石墩入雾'
  m.onBeforeCompile=sh=>{
    sh.uniforms.uTime=clock
    sh.vertexShader='varying vec3 pier;\n'+sh.vertexShader.replace('#include <project_vertex>',`
    vec4 anchor=vec4(transformed,1.);
    #ifdef USE_INSTANCING
      anchor=instanceMatrix*anchor;
    #endif
    pier=(modelMatrix*anchor).xyz;
    #include <project_vertex>
    `)
    sh.fragmentShader='varying vec3 pier; uniform float uTime;\n'+sh.fragmentShader.replace('#include <opaque_fragment>',`
      float mistDepth=-pier.y+.57*cos(pier.z*.53+uTime*.17)+.73*sin(pier.x*.48-uTime*.12);
      outgoingLight=mix(outgoingLight,vec3(.031,.084,.146),smoothstep(6.,13.,mistDepth));
      #include <opaque_fragment>
      gl_FragColor.a*=1.-smoothstep(8.,13.,mistDepth);
    `)
  }
}
stage.traverse(o=>{if(o.isMesh&&o.material.name==='W_PH_rock_face_02')stoneScan=o.material.map})
stage.traverse(o=>{
 if(o.userData.mechanism)arm[o.userData.mechanism.split(' ')[0]]=o
 if(o.userData.effect){animateFilm(o,o.userData.effect);return}
 if(!o.isMesh)return
 const m=o.material,n=m.name.slice(2)
 if(m.map)m.map.anisotropy=Math.min(6,renderer.capabilities.getMaxAnisotropy())
 if(n.startsWith('立绘')){
   const f=unlit(o,{transparent:true,alphaTest:.065,depthWrite:false})
   o.renderOrder=10;f.forceSinglePass=true
   palette(f,.73,.83)
   wind(f,'float b=uv.y; transformed.x+=sin(t*2.43+position.z*5.+position.x*4.)*.017*b*abs(position.x);')
   actors.push(o)
 }else if(n==='湿石接触影'){
   const f=unlit(o,{transparent:true,depthWrite:false,fog:false,blending:T.MultiplyBlending,premultipliedAlpha:true,toneMapped:false})
   f.onBeforeCompile=sh=>{sh.fragmentShader=sh.fragmentShader.replace('#include <map_fragment>','#include <map_fragment>\n diffuseColor.rgb=mix(vec3(1.),diffuseColor.rgb,.89);')}
   o.renderOrder=4
 }else if(n==='星河薄光'){
   const f=unlit(o,{transparent:true,depthWrite:false,fog:false,blending:T.AdditiveBlending,opacity:.667})
   palette(f,.62,.61);f.color.setRGB(.75,1.14,1.35)
   fade(f,'diffuseColor.a*=.82+.17*sin(23.*vMapUv.x-uTime*1.52+vMapUv.y*4.);')
   o.renderOrder=3
 }else if(n==='苍穹'){
   sky=o
   const f=unlit(o,{fog:false,depthWrite:false})
   palette(f,.511,1.13);o.renderOrder=-100
   // 等距柱面月面附近校正放大率，月轮只露在低视角的远峰间。
   const envFilm=f.onBeforeCompile
   f.onBeforeCompile=sh=>{
      envFilm(sh)
      sh.fragmentShader=sh.fragmentShader.replace('#include <map_fragment>',`
       vec2 delta=vMapUv-vec2(.453,.664);
       vec2 uvNight=vec2(vMapUv.x,vMapUv.y-.034)+.646*delta*(1.-smoothstep(.028,.184,length(delta)));
       diffuseColor*=texture2D(map,uvNight);
      `)
   }
   o.rotation.y=-.201

 }else if(n.startsWith('远山')){
   farLayer=o
   const f=unlit(o,{fog:false,transparent:true,depthWrite:false})
   palette(f,.72,1.18)
   fade(f,'diffuseColor.a*=1.-smoothstep(.639,.715,1.-vMapUv.y);')
   f.forceSinglePass=true;o.renderOrder=-92
 }else if(n.startsWith('雾带')){
   const f=unlit(o,{transparent:true,fog:false,depthWrite:false,opacity:.106,blending:T.AdditiveBlending})
   f.forceSinglePass=true
   palette(f,.61,m.userData.level14)
   veils.push(o);o.renderOrder=-73
   wind(f,'transformed.y+=1.45*sin(.16*position.x+t*.23)+1.88*cos(.12*position.z+.16*t);')
 }else if(n.startsWith('云海')){
   const i=Number(n.at(-1))
   const f=unlit(o,{fog:false,transparent:true,depthWrite:false,opacity:m.userData.opacity14})
   palette(f,.61,m.userData.level14*1.18);f.color.setRGB(.56,1.18,2.04)
   fade(f,`diffuseColor.a *= 1.0-smoothstep(.121,.413,distance(vMapUv,vec2(.5)));
     diffuseColor.a *= ${i===0?'1.':'.70+.15*sin(57.*vMapUv.y+28.*vMapUv.x+uTime*.127)+.145*cos(vMapUv.x*43.-uTime*.16)'};
   `)
   wind(f,'transformed.y+=2.32*sin(position.x*.097+t*.16)*cos(position.z*.14+t*.22);transformed.x+=1.83*sin(position.z*.157+t*.13);')
   f.forceSinglePass=true;f.map=f.map.clone();f.map.needsUpdate=true
   f.map.wrapS=f.map.wrapT=T.MirroredRepeatWrapping
   const sea=f.onBeforeCompile
   f.onBeforeCompile=sh=>{
     sea(sh)
     sh.fragmentShader=sh.fragmentShader.replace('#include <map_fragment>',`
      vec2 uv1 = vMapUv * vec2(2.15,3.78);
      vec3 ripple=texture2D(map,uv1*1.61 + vec2(.017*sin(uTime*.15),.028*sin(uTime*.068))).rgb;
      vec3 broad=texture2D(map,uv1+vec2(.071,-.064)*ripple.gb).rgb;
      diffuseColor.rgb *= (broad*.89+ripple*.156);
     `)
   }
   clouds[i]=f.map;o.renderOrder=-85+i
 }else{
   if(!solids.has(m)){
     solids.add(m)
     m.side=T.DoubleSide;m.envMapIntensity=.42
     const tint=m.userData.tint14
     if(tint)m.color.setRGB(...tint)
     if(n==='针叶簇'||n==='团叶'){
       m.transparent=false;m.depthWrite=true;m.alphaTest=.103;m.alphaToCoverage=false;m.roughness=.82
       const maple=n==='团叶'
       if(maple){
          m.emissiveMap=m.map;m.emissive.setRGB(.27,.15,.051);m.color.setRGB(.87,.65,.47)
       }else{m.color.setRGB(.8,1.05,1.3);m.emissiveMap=m.map;m.emissive.setRGB(.084,.169,.202)}
       wind(m,'float tip=uv.y; transformed.x+=tip*(.13*sin(t*1.61+position.z*1.38)+.036*sin(3.47*t+position.x*3.)); transformed.z+=tip*.109*sin(t*1.73+position.x);')
     }else if(n.startsWith("PH_")){
       if(/pine|island/.test(n)){
         m.transparent=false;m.depthWrite=true;m.alphaTest=.29
         m.normalScale.setScalar(.68)
         if(/twig|leaves|branches/.test(n)){
           wind(m,'float tip=clamp(position.y*.23,0.,1.); transformed.x+=tip*(.083*sin(t*1.45+position.z*1.37)+.034*sin(3.11*t+position.x*3.)); transformed.z+=tip*.072*sin(t*2.2+position.x);')
           if(n.includes('leaves')){m.emissiveMap=m.map;m.emissive.setRGB(2.65,.265,.012);m.color.setRGB(7.15,.48,.12)}
         }
       }else{
          m.normalScale.setScalar(1.14);m.color.setRGB(.57,.77,.91);ridge(m)
       }
     }else if(tint){
       m.normalScale.setScalar(m.userData.strength14||.5);m.roughness=.74
       m.color.g*=.97;m.color.b*=.89
       if(n==='玄青石')m.roughness=.59
     }
     if(n.startsWith("孔雀蓝")){m.color.setScalar(.49);m.roughness=.53}
     if(n==='月下青石'||n==='阶石'||n.startsWith('错金银'))foundationFog(m)
     if(n==='月下青石'){m.color.setScalar(.66);m.normalScale.setScalar(.6)}
     if(n.startsWith('铜胎'))m.color.multiplyScalar(1.49)
     if(n.startsWith('鎏金'))m.color.multiplyScalar(1.78)
   }
   o.castShadow=true;o.receiveShadow=true
   const k=o.geometry.uuid+':'+m.uuid
   if(!batches.has(k))batches.set(k,[])
   batches.get(k).push(o)
 }
})

for (const o of actors) {
 const m=o.material.clone()
 m.depthFunc=T.GreaterDepth;m.opacity=.59;m.forceSinglePass=true
 palette(m,.25,.67)
 const ghost=new T.Mesh(o.geometry,m)
 ghost.name='透视'+o.name;ghost.renderOrder=9;ghost.visible=false
 o.add(ghost);ghosts.push(ghost)
}
// 相同网格复用同一组顶点，石栏、松树等按原有世界矩阵批量显示。
for(const list of batches.values()){
 if(list.length<2||list.some(x=>x.name.includes('ARM_')))continue
 const first=list[0],batch=new T.InstancedMesh(first.geometry,first.material,list.length)
 list.forEach((o,i)=>{batch.setMatrixAt(i,o.matrixWorld);o.removeFromParent()})
 batch.castShadow=true;batch.receiveShadow=true;batch.name='合批 '+first.name
 world.add(batch)
}
// 五圈保留各自环心；外圈带轴和枢钉绕竖轴公转，内规围绕极轴转。
const center=new V(-20.65217,3.7332,-7.2265),Y=new V(0,1,0)
const pole=new V(.6,.705,.314536).normalize().applyAxisAngle(Y,.34)
const speed={'地平':-.084,'天经':.097,'黄道':-.177,'赤道':.192,'游规':-.26}
const q=new T.Quaternion(), q2=new T.Quaternion()
for(const [key,o] of Object.entries(arm)){
 if(!(key in speed)&&!key.startsWith('枢钉')&&key!=='北极轴')continue
 const start=o.quaternion.clone(),r=o.position.clone().sub(center)
 drives.push(t=>{
    q.setFromAxisAngle(Y,.125*t)
    o.position.copy(r).applyQuaternion(q).add(center)
    o.quaternion.copy(q)
    if(key==='游规'||key==='枢钉3'){
      q2.setFromAxisAngle(pole,-.285*t);o.quaternion.multiply(q2)
      o.position.copy(r).applyQuaternion(q2).applyQuaternion(q).add(center)
    }
    o.quaternion.multiply(start)
    if(speed[key])o.rotateY(speed[key]*t)
 })
}
for(const [tag,items] of Object.entries(sparks)){
 if(!items.length)continue
 const star=tag==='STAR'
 const m=new T.MeshBasicMaterial({color:star?0xb9dfff:0xffe7bc,transparent:true,depthWrite:false,blending:T.AdditiveBlending,fog:false})
 const b=new T.InstancedMesh(items[0].geometry,m,items.length)
 const d=new T.Object3D()
 b.frustumCulled=false;b.renderOrder=star?-91:6;world.add(b)
 items.forEach(o=>o.removeFromParent())
 drives.push(t=>{
   b.rotation.y=star?.0027*t:0
   items.forEach((o,i)=>{
     if(star){d.position.copy(o.position);d.scale.setScalar(.71+.35*sin(t*1.42+i*4.8))}
     else{
        const g=(i*.61803+t*.022)%1,v=g*2-1,k=Math.abs(v)
        d.position.set(14.94*v*(1+k-k*k),.026+.069*(1+sin(t*1.76+i)), -14.94*.407*sin(Math.PI*v)*(.935+.065*k)+.19*sin(i*4.1+t*.33))
        d.scale.setScalar((.74+.38*sin(t*2.31+i))*min(1,g*13,13*(1-g)))
     }
     d.updateMatrix();b.setMatrixAt(i,d.matrix)
   })
   b.instanceMatrix.needsUpdate=true
 })
}
const env=new T.PMREMGenerator(renderer)
const probe=new T.Scene();probe.add(sky.clone())
const ibl=env.fromScene(probe,.035,.15,880)
world.environment=ibl.texture;world.environmentIntensity=.48
env.dispose()
const moon=new T.DirectionalLight(0xa1d9ff,2.17)
moon.position.set(-49,56,-65)
moon.castShadow=true
moon.shadow.mapSize.set(2048,2048)
Object.assign(moon.shadow.camera,{left:-32,right:32,bottom:-32,top:32,near:5,far:161})
moon.shadow.camera.updateProjectionMatrix()
moon.shadow.normalBias=.035;moon.shadow.bias=-.00014;moon.shadow.radius=2.24
world.add(moon)
world.add(new T.HemisphereLight(0x86c9fa,0x415872,.39))
function point(c,i,x,y,z,d,pulse=false){
 const l=new T.PointLight(c,i,d,2);l.position.set(x,y,z);world.add(l)
 if(pulse)drives.push(t=>l.intensity=i*flicker(t,x))
}
point(0xff9339,57,19.99,.57,-7,8.35,true)
point(0xff671f,44,19.61,2.38,-3.98,7.22,true)
point(0xffaf59,29,0,-2.88,-29.34,8.41,true)
point(0x99daff,596,-6.1,16,-9,37)
point(0xffb361,112,-17.6,6.98,-2.73,12,true)
renderer.shadowMap.needsUpdate=true
// 方向不作限位，绕过背面后仍沿原方向走。目标点可落在八个人物或任一建筑。
const start={az:0,down:51,r:57.6,x:0,y:0,z:0},desired={...start},state={...start}
const spots=[
 [0,0,0,57.6],[-20.652,3.33,-7.226,13.49],[20,.99,-6.17,14.61],
 [0,-3.55,-29.5,14.81],[2.49,-4.31,-29.17,6.64],[-2.57,-4.14,-29.16,6.64],
 [0,0,0,139],[8.81,0,1.38,7.2],[-8.81,0,-1.38,7.2]
]
let through=false,idle=performance.now(),paused=matchMedia('(prefers-reduced-motion: reduce)').matches,show=true
const held=new Map(),pickRay=new T.Raycaster()
let pinch=0
function activity(){idle=performance.now()}
function zoom(delta){desired.r=clamp(desired.r*Math.exp(delta),6.25,144);activity()}
function gap(){let [a,b]=held.values();return Math.hypot(a.x-b.x,a.y-b.y)}
function focus([x,y,z,r]){
 Object.assign(desired,{x,y,z,r});activity()
}
function reset(){Object.assign(desired,start,{az:360*Math.round(state.az/360)});activity()}
function clickFocus(e){
 const v=new T.Vector2(2*e.clientX/canvas.clientWidth-1,1-2*e.clientY/canvas.clientHeight)
 pickRay.setFromCamera(v,eye)
 const list=pickRay.intersectObjects(actors,false)
 if(show&&list.length){
    const h=list[0].object.position;focus([h.x,h.y+.84,h.z,6.25]);return
 }
 const v3=pickRay.ray.intersectPlane(new T.Plane(Y,0),new V())
 if(!v3)return
 const {x,z}=v3
 if(Math.hypot(x,z)<16.6){focus([x,0,z,9]);return}
 if(z< -19&&Math.abs(x)<6){focus(spots[3]);return}
 if(x< -15&&Math.abs(z+7)<13){focus(spots[1]);return}
 if(x>15&&Math.abs(z+7)<13){focus(spots[2]);return}
 reset()
}
canvas.onpointerdown=e=>{
 canvas.setPointerCapture(e.pointerId)
 held.set(e.pointerId,{x:e.clientX,y:e.clientY})
 if(held.size===2)pinch=gap()
 activity()
}
canvas.onpointermove=e=>{
 const p=held.get(e.pointerId);if(!p)return
 let dx=e.clientX-p.x,dy=e.clientY-p.y
 held.set(e.pointerId,{x:e.clientX,y:e.clientY})
 if(held.size===1){
   desired.az=desired.az-dx*216/canvas.clientWidth
   desired.down=clamp(desired.down+dy*62/canvas.clientHeight,30,65)
 }else if(held.size===2){
   let d=gap();if(d>1&&pinch>1)zoom(Math.log(pinch/d));pinch=d
 }
 activity()
}
canvas.onpointerup=canvas.onpointercancel=canvas.onlostpointercapture=e=>held.delete(e.pointerId)
canvas.onwheel=e=>{e.preventDefault();zoom(e.deltaY*(e.deltaMode?.018:.00094))}
canvas.ondblclick=clickFocus
addEventListener('keydown',e=>{
 if(e.repeat&&e.code==='Space')return
 if(/^Digit[0-8]$/.test(e.code)){focus(spots[+e.code.slice(-1)]);return} 
 switch(e.code){
   case 'Space':e.preventDefault();paused=!paused;break
   case 'KeyX':through=!through;for(const x of ghosts)x.visible=through;break
   case 'Escape':case 'KeyR':reset();break
   case 'KeyH':show=!show;stage.traverse(o=>{if(o.name.startsWith('R_ACTOR_')||o.name.startsWith('R_CONTACT_'))o.visible=show});break
   case 'ArrowRight':desired.az=desired.az+15;break
   case 'ArrowLeft':desired.az=desired.az-15;break
   case 'ArrowDown':desired.down=clamp(desired.down+5,30,65);break
   case 'ArrowUp':desired.down=clamp(desired.down-5,30,65);break
   case 'Equal':zoom(-.2);break;case 'Minus':zoom(.2);break;default:return
 }
 activity()
})

let then=performance.now(),time=0,frames=0,lastShadow=-10
const smooth=k=>(k=clamp(k,0,1),k*k*(3-2*k))
const target=new V()
function render(t){
 const a=state.az*DEG,p=state.down*DEG,d=state.r
 const far=smooth((d-59)/85),focusWeight=1-smooth((d-25)/50)
 const off=-1.57*smooth((d-16)/38)*(1-far)
 target.set(state.x*focusWeight-off*sin(a),state.y*focusWeight-12.5*far,state.z*focusWeight-off*cos(a))
 // 无选点直接推到最近时，焦点落在二郎身上，避免只拍到脚下的石缝。
 if(show){
    const k=smooth((22-d)/15.75)*(1-smooth(Math.hypot(state.x,state.z)/2.6))
    target.x+=1.89*k;target.z-=4.3*k;target.y+=1.01*k
 }
 const x=target.x+d*cos(p)*sin(a),z=target.z+d*cos(p)*cos(a)
 // 保证镜头在主台、铜环、檐口或山门上方，插值过程中也沿外包络掠过。
 const guard=(cx,cz,h,r)=>h*smooth((r+4-Math.hypot(x-cx,z-cz))/4)
 let altitude=max(target.y+d*sin(p),lerp(2.99,0.08,smooth((-target.z-20)/6)*smooth((-z-23)/4)),5.56*smooth((Math.hypot(x,z)-14)/3.5)*(1-smooth((Math.hypot(x,z)-22)/3.8)),guard(-20.65,-7.23,8.62,4.6),guard(20,-6.2,6.22,6.5))
 const horizontal=max(d*cos(p),(altitude-target.y)/Math.tan(65*DEG))
 eye.position.set(target.x+horizontal*sin(a),altitude,target.z+horizontal*cos(a));eye.lookAt(target)
 sky.position.copy(eye.position);farLayer.position.copy(eye.position);clock.value=t
 for(const [i,o] of actors.entries()){
    o.quaternion.copy(eye.quaternion);o.rotateX(Math.PI/2)
    o.scale.z=1+.013*sin(t*1.89+i*1.46)+.0025*cos(t*3.78+i)
    o.scale.x=1+.006*sin(t*1.89+i*1.46-.81)
 }
 for(let i=0;i<veils.length;i++)veils[i].rotation.y=.17*sin(t*(.042+i*.007))
 for(let i=0;i<clouds.length;i++)clouds[i].offset.set(sin(.018*t+i)*.054,sin(.022*t+i)*.037)
 for(const drive of drives)drive(t)
 if(Math.abs(t-lastShadow)>.26){renderer.shadowMap.needsUpdate=true;lastShadow=t}
 renderer.render(world,eye)
 frames++
}
let recording=false
function draw(now){
 const dt=clamp((now-then)/1000,0,.08);then=now
 if(!recording){
   if(!paused){
      time+=dt
      if(!held.size&&now-idle>4500)desired.az+=dt*2.05
   }
   const factor=1-exp(-dt*12.6)
   for(const k in state)state[k]=Math.abs(desired[k]-state[k])<1e-5?desired[k]:lerp(state[k],desired[k],factor)
   render(time)
   if(frames===2){load.style.opacity=0;setTimeout(()=>load.remove(),520);document.documentElement.dataset.ready='true';activity()}
 }
 requestAnimationFrame(draw)
}
window.观星台=()=>({方位:state.az,俯角:state.down,实际俯角:Math.atan2(eye.position.y-target.y,Math.hypot(eye.position.x-target.x,eye.position.z-target.z))/DEG,距离:state.r,已暂停:paused,人物:actors.length,透视:through,帧数:frames,绘制:renderer.info.render.calls,三角面:renderer.info.render.triangles,时间:time,环数:Object.keys(speed).filter(k=>arm[k]).length,近景:target.toArray(),镜头:eye.position.toArray(),动件:fx.length})
if(location.search.includes('capture')){
 window.取帧=(sec,params,record=true)=>{
    recording=true;Object.assign(state,start,params)
    render(sec)
    return record?canvas.toDataURL('image/jpeg',.955).split(',')[1]:window.观星台()
 }
}
requestAnimationFrame(draw)
