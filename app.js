import * as T from 'three'
import { OrbitControls } from 'three/addons/controls/OrbitControls.js'
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js'
import { DRACOLoader } from 'three/addons/loaders/DRACOLoader.js'
import { Reflector } from 'three/addons/objects/Reflector.js'

const $ = s => document.querySelector(s)
const icons = {
  sun:'M17 12a5 5 0 1 1-10 0 5 5 0 1 1 10 0M12 2v2m0 16v2M2 12h2m16 0h2M5 5l1.5 1.5m11 11L19 19M5 19l1.5-1.5m11-11L19 5',
  moon:'M21 14A9 9 0 0 1 10 3a9 9 0 1 0 11 11Z',
  list:'M4 5h16v15H4zM4 11h16M10 8h4m-4 7h4M6 20v2m12-2v2',
  eye:'M2 12Q12 -3 22 12Q12 27 2 12ZM15 12a3 3 0 1 1-6 0 3 3 0 1 1 6 0',
  top:'M3 3h18v18H3zM11 3v7m0 6v5m0-10h5',
  door:'M4 21V3h14v18M4 3l10 3v16L4 20m7-8v2m4 7h6',
  close:'M6 6l12 12M6 18L18 6',photo:'M4 5h16v14H4zM4 16l5-5 4 4 2-2 5 5M15.5 9.2v.1',prev:'M15 5l-7 7 7 7',next:'M9 5l7 7-7 7'
}
for (const b of document.querySelectorAll('[data-icon]')) {
  b.insertAdjacentHTML('afterbegin', `<svg aria-hidden="true" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><path d="${icons[b.dataset.icon]}"/></svg>`)
  b.title = b.ariaLabel || ''
}

const canvas = $('canvas'), mobile = matchMedia('(pointer:coarse)').matches
const renderer = new T.WebGLRenderer({canvas, antialias:!mobile})
renderer.toneMapping = T.AgXToneMapping
const scene = new T.Scene(), camera = new T.PerspectiveCamera(68,1,.025,150)
camera.rotation.order = 'YXZ'
const orbit = new OrbitControls(camera,canvas)
orbit.enabled = orbit.enablePan = false
orbit.maxPolarAngle = Math.PI * .44
orbit.minDistance = 2
orbit.maxDistance = 18
orbit.addEventListener('change', redraw)
const draco = new DRACOLoader().setDecoderPath('./lib/libs/draco/gltf/').setWorkerLimit(mobile ? 2 : 3)
const loader = new GLTFLoader().setDRACOLoader(draco)
const V = T.Vector3, clamp = T.MathUtils.clamp
let data, entries, current, design, bundle, choices = [], night = false, above = false
let frame, lastTime, flight
function resize() {
  renderer.setPixelRatio(Math.min(devicePixelRatio,mobile ? 1.5 : 2))
  renderer.setSize(innerWidth,innerHeight,false)
  camera.aspect = innerWidth/innerHeight
  camera.updateProjectionMatrix()
  if(above) overhead()
  redraw()
}
window.addEventListener('resize',resize)
canvas.addEventListener('webglcontextrestored',()=>{ if(bundle) lighting() })

// Group coplanar triangles across duplicated UV seams, retaining the exact outline.
function mirrorFaces(mesh) {
  const {index,attributes:{position}} = mesh.geometry
  const planes = new Map(), result = []
  for(let i=0;i<(index?.count ?? position.count);i+=3) {
    const points = [i,i+1,i+2].map(j=>new V().fromBufferAttribute(position,index ? index.getX(j) : j))
    const tri = new T.Triangle(...points), normal = tri.getNormal(new V())
    const area = tri.getArea()
    if(!area) continue
    const key = [...normal,normal.dot(points[0])].map(v=>Math.round(v*1000)).join()
    if(!planes.has(key)) planes.set(key,new Map())
    const vertices = planes.get(key)
    const keys = points.map(p=>p.toArray().map(v=>Math.round(v*10000)).join())
    const adjacent = new Set(keys.map(k=>vertices.get(k)).filter(Boolean))
    const face = adjacent.values().next().value || {mesh,normal,area:0,points:[],keys:new Set()}
    if(!adjacent.size) result.push(face)
    for(const other of adjacent) if(other!==face) {
      for(const k of other.keys) { vertices.set(k,face); face.keys.add(k) }
      face.points.push(...other.points)
      face.area += other.area
      other.area = 0
    }
    face.area += area
    face.points.push(...points)
    for(const k of keys) { vertices.set(k,face); face.keys.add(k) }
  }
  // Ignore narrow bevels and the rear plate of a solid mirror.
  const center = mesh.worldToLocal(new V(...design.stred))
  const surfaces = result.filter(f=>f.area>.005)
  const front = surfaces.filter(f=>f.normal.dot(center.clone().sub(f.points[0]))>0)
  return front.length ? front : surfaces
}

function mirrors(b,faces) {
  const size = mobile ? 512 : 768
  for(const {mesh,normal,points} of faces.sort((a,b)=>b.area-a.area).slice(0,3)) {
    const origin = points[0].clone()
    if(mesh.worldToLocal(new V(...design.stred)).sub(origin).dot(normal)<0) normal.negate()
    const q = new T.Quaternion().setFromUnitVectors(new V(0,0,1),normal)
    const inv = q.clone().invert()
    const geometry = new T.BufferGeometry().setFromPoints(points.map(p=>p.sub(origin).applyQuaternion(inv)))
    const mirror = new Reflector(geometry,{textureWidth:size,textureHeight:size,multisample:0,color:0xbcbcbc})
    mirror.position.copy(origin).addScaledVector(normal,.001)
    mirror.quaternion.copy(q)
    mirror.material.side = T.DoubleSide
    const reflect = mirror.onBeforeRender
    mirror.onBeforeRender = function(...args) {
      // Exclude other reflectors from this pass to avoid recursive renders.
      for(const m of bundle.mirrors) m.visible = false
      reflect.apply(this,args)
      for(const m of bundle.mirrors) m.visible = true
    }
    mesh.add(mirror)
    b.mirrors.push(mirror)
  }
}

function prepare(b) {
  const faces = []
  b.root.updateMatrixWorld(true)
  b.root.traverse(node=>{
    const d = node.userData
    if(d.uhol != null || d.vysuv != null) {
      b.parts.set(node,{node,pos:node.position.clone(),q:node.quaternion.clone(),value:0,target:0})
    }
    if(node.name==='okolie') b.hidden.push(node)
    if(!node.isMesh) return
    const old = node.material, info = old.userData, name = info.mat || old.name
    if(name==='Strop') b.hidden.push(node)
    const mirror = name==='Zrkadlo'
    if(mirror) faces.push(...mirrorFaces(node))
    const geo = node.geometry
    const vertex = !!(geo.attributes._den && geo.attributes._vecer)
    if(vertex) b.vertex.add(geo)
    const opacity = info.alfa ?? old.opacity
    const mat = new T.MeshBasicMaterial({
      color:mirror ? 0xe6edf0 : old.color, map:mirror ? null : old.map, side:old.side,
      opacity, transparent:opacity<1, depthWrite:opacity>=1, vertexColors:vertex,
      lightMapIntensity:4*Math.PI, // MeshBasic multiplies irradiance by RECIPROCAL_PI.
      combine:T.MixOperation, reflectivity:info.kov ? .5 : .08
    })
    node.material = mat
    b.materials.push({mat,name,map:mat.map,maps:b.maps,base:mat.color.clone(),lamp:info.svieti,
      glossy:!mirror && (info.kov || info.drs<.35), baked:!vertex && !mirror})
  })
  mirrors(b,faces)
}

function roomBundle() {
  const b = {root:new T.Group(),slots:[],parts:new Map(),hidden:[],mirrors:[],materials:[],vertex:[]}
  b.cube = new T.WebGLCubeRenderTarget(mobile ? 128 : 256,{type:T.HalfFloatType})
  b.probe = new T.CubeCamera(.04,120,b.cube)
  b.probe.position.fromArray(design.stred)
  scene.add(b.root)
  return b
}

function refresh() {
  const b = bundle, models = b.slots.map(s=>s.model).filter(Boolean)
  for(const key of ['hidden','mirrors','materials']) b[key] = models.flatMap(m=>m[key])
  b.vertex = models.flatMap(m=>[...m.vertex])
  b.parts = new Map(models.flatMap(m=>[...m.parts]))
  updateParts()
  lighting()
}

function lighting() {
  $('#day').ariaPressed = String(!night)
  $('#night').ariaPressed = String(night)
  scene.background = new T.Color(night ? 0x142542 : 0xbfe2fb)
  renderer.toneMappingExposure = night ? 2.4 : 1.85
  const b = bundle
  if(!b) return
  for(const g of b.vertex) g.setAttribute('color',g.attributes[night ? '_vecer' : '_den'])
  const paint = choices.find(o=>o?.farba)?.farba
  for(const {mat,name,map,maps,base,lamp,baked,glossy} of b.materials) {
    const painted = paint && name==='Dvere'
    if(mat.map!==(painted ? null : map)) { mat.map = painted ? null : map; mat.needsUpdate = true }
    mat.color.copy(painted ? new T.Color(paint) : base).multiplyScalar(lamp && night ? 5 : 1)
    if(baked) mat.lightMap = maps[+night]
    if(glossy) { mat.envMap = null; mat.needsUpdate = true }
  }
  for(const n of b.hidden) n.visible = true
  for(const m of b.mirrors) m.visible = false
  b.probe.update(renderer,scene)
  for(const m of b.mirrors) m.visible = true
  for(const n of b.hidden) n.visible = !above
  for(const {mat,glossy} of b.materials) if(glossy) {
    mat.envMap = b.cube.texture
    mat.needsUpdate = true
  }
  redraw()
}

function dispose(b) {
  if(!b) return
  b.root?.removeFromParent()
  b.root?.traverse(n=>n.geometry?.dispose())
  for(const m of b.mirrors) m.dispose()
  for(const {mat} of b.materials) mat.dispose()
  for(const t of b.textures) { t.dispose(); t.image?.close?.() }
  renderer.renderLists.dispose()
}

function progress(value) {
  $('#status span').textContent = 'Načítavam návrh · '+Math.round(value)+' %'
  $('progress').value = value
}
function error(message,retry) {
  $('#status').hidden = false
  $('#status span').textContent = message
  $('progress').hidden = false
  $('progress').value = 0
  $('#status button').hidden = false
  $('#status button').onclick = retry
}
function status() {
  const {slots} = bundle
  const failed = slots.filter(s=>s.failed)
  if(failed.length) {
    error('Návrh '+current.id+' sa nepodarilo načítať.',()=>{
      for(const s of failed) load(s,s.id)
    })
    return
  }
  const active = slots.filter(s=>s.controller)
  $('#status').hidden = !active.length
  $('#status button').hidden = true
  $('#status button').onclick = null
  if(active.length) progress(active.reduce((sum,s)=>sum+s.progress,0)/active.length)
}

function showChoice(slot) {
  if(bundle.focus!==slot) return
  bundle.focus = null
  const pair = design.kamery[slot.group.pohlad]
  if(!above && pair) view(pair)
}

async function load(slot,id) {
  slot.controller?.abort()
  slot.controller = null
  slot.failed = false
  slot.id = id
  if(slot.model?.id===id) {
    status()
    showChoice(slot)
    return
  }
  const controller = slot.controller = new AbortController()
  const {signal} = controller
  const b = {id,maps:[],textures:new Set(),materials:[],vertex:new Set(),mirrors:[],parts:new Map(),hidden:[]}
  function report(value) {
    slot.progress = value
    status()
  }
  report(0)
  const sizes = [4e6,250000,250000], counts = [0,0,0]
  async function download(suffix,i) {
    const response = await fetch('./modely/'+encodeURIComponent(id)+suffix+'?v='+(data.verzie?.[id+suffix] || ''),{signal})
    if(!response.ok) throw Error(response.status)
    sizes[i] = +response.headers.get('content-length') || sizes[i]
    const reader = response.body.getReader(), chunks = []
    while(true) {
      const {done,value} = await reader.read()
      if(done) break
      counts[i]+=value.length
      chunks.push(value)
      if(!signal.aborted) report(Math.min(90,90*counts.reduce((a,b)=>a+b)/sizes.reduce((a,b)=>a+b)))
    }
    return new Blob(chunks,{type:i ? 'image/webp' : 'model/gltf-binary'})
  }
  try {
    const [model,...maps] = await Promise.all(['.glb','_den.webp','_vecer.webp'].map(download))
    if(signal.aborted) return
    report(92)
    const buffer = await model.arrayBuffer()
    if(signal.aborted) return
    b.root = (await loader.parseAsync(buffer,'./modely/')).scene
    b.root.traverse(n=>{
      if(!n.isMesh) return
      for(const t of Object.values(n.material)) if(t?.isTexture) b.textures.add(t)
      n.material.dispose()
    })
    for(const blob of maps) {
      if(signal.aborted) return dispose(b)
      const t = new T.Texture(await createImageBitmap(blob,{colorSpaceConversion:'none'}))
      t.channel = 1
      t.flipY = false
      t.colorSpace = T.SRGBColorSpace
      t.needsUpdate = true
      b.maps.push(t)
      b.textures.add(t)
    }
    if(signal.aborted) return dispose(b)
    report(98)
    prepare(b)
  } catch(e) {
    dispose(b)
    if(signal.aborted) return
    controller.abort()
    slot.controller = null
    slot.failed = true
    console.warn(e)
    status()
    return
  }
  dispose(slot.model)
  slot.model = b
  slot.controller = null
  bundle.root.add(b.root)
  refresh()
  status()
  showChoice(slot)
}

const keys = new Set(), pointers = new Map(), stick = new T.Vector2()
const ray = new T.Raycaster()
const eye = 1.55
function limit(pos) {
  const [w,d] = design.rozmer
  pos.set(clamp(pos.x,.2,w-.2),eye,clamp(pos.z,.2,d-.2))
  if(design.vyklenok) { // solid corner: push out along the shorter way
    const x = design.vyklenok[0]-.15, z = design.vyklenok[3]+.15
    if(pos.x>x && pos.z<z) pos.x-x<z-pos.z ? pos.x = x : pos.z = z
  }
  if(design.sikmina) pos.y = Math.min(eye,design.sikmina[0]+design.sikmina[1]*pos.z-.12) // duck under the slope
  return pos
}
function mode(top) {
  above = top
  flight = null
  orbit.enabled = top
  $('#inside').ariaPressed = String(!top)
  $('#above').ariaPressed = String(top)
  $('#stick').hidden = top
  resetInput()
  if(bundle) for(const n of bundle.hidden) n.visible = !top
}
function zoom(fov) {
  camera.fov = clamp(fov,35,95)
  camera.updateProjectionMatrix()
  redraw()
}
function view([from,to],smooth=true) {
  mode(false)
  const pos = limit(new V(...from))
  const q = new T.Quaternion().setFromRotationMatrix(new T.Matrix4().lookAt(pos,new V(...to),camera.up))
  if(smooth && !matchMedia('(prefers-reduced-motion: reduce)').matches) {
    flight = {pos,q,start:performance.now(),from:camera.position.clone(),rotation:camera.quaternion.clone(),fov:camera.fov}
  } else {
    camera.position.copy(pos)
    camera.quaternion.copy(q)
    zoom(68)
  }
  redraw()
}
function overhead() {
  mode(true)
  zoom(53)
  const [w,d] = design.rozmer
  orbit.target.set(w/2,.7,d/2)
  const dist = Math.max(d*2.4,w*1.65/camera.aspect)
  orbit.maxDistance = Math.max(18,dist*1.5)
  camera.position.copy(orbit.target).addScaledVector(new V(.22,1,.44).normalize(),dist)
  orbit.update()
  redraw()
}
function cancelFlight() {
  if(!flight) return
  flight = null
  limit(camera.position)
  camera.rotation.z = 0
  redraw()
}
function updateParts() {
  const parts = bundle ? [...bundle.parts.values()] : []
  const all = parts.length && parts.every(p=>p.target)
  const label = all ? 'Zavrieť všetko' : 'Otvoriť všetko'
  $('#open').disabled = !parts.length
  $('#open span').textContent = $('#open').ariaLabel = $('#open').title = label
  $('#open').onclick = ()=>{
    for(const part of parts) part.target = all ? 0 : 1
    updateParts()
    redraw()
  }
}
function pick(x,y) {
  if(!bundle) return
  ray.setFromCamera(new T.Vector2(x/innerWidth*2-1,1-y/innerHeight*2),camera)
  for(const {object} of ray.intersectObject(bundle.root)) {
    let part,root,hidden = false
    for(let n=object;n;n=n.parent) {
      hidden ||= !n.visible
      part ||= bundle.parts.get(n)
      root ||= n.userData.koren
    }
    if(hidden) continue
    const group = part ? [part] : [...bundle.parts.values()].filter(p=>root && p.node.userData.koren===root)
    if(group.length) {
      const target = group.every(p=>p.target) ? 0 : 1
      for(const p of group) p.target = target
      updateParts()
      redraw()
    }
    if(group.length || !object.material.transparent) break
  }
}
function redraw() {
  if(!frame) frame = requestAnimationFrame(render)
}
function render(time) {
  frame = 0
  const dt = Math.min(.05,(time-(lastTime ?? time-16))/1000)
  lastTime = time
  if(flight) {
    const f = flight, t = clamp((time-f.start)/650,0,1), s = t*t*(3-2*t)
    camera.position.lerpVectors(f.from,f.pos,s)
    camera.quaternion.slerpQuaternions(f.rotation,f.q,s)
    zoom(T.MathUtils.lerp(f.fov,68,s))
    if(t===1) flight = null
  }
  if(!above && design && (keys.size || stick.lengthSq())) {
    const held = (a,b)=>Number(keys.has(a)||keys.has(b))
    const dx = held('KeyD','ArrowRight')-held('KeyA','ArrowLeft')+stick.x
    const dz = held('KeyS','ArrowDown')-held('KeyW','ArrowUp')+stick.y
    const move = new V(dx,0,dz).clampLength(0,1).applyAxisAngle(camera.up,camera.rotation.y)
    limit(camera.position.addScaledVector(move,dt*1.35))
    redraw()
  }
  if(bundle) for(const p of bundle.parts.values()) {
    if(p.value===p.target) continue
    p.value += clamp(p.target-p.value,-dt*1.65,dt*1.65)
    const s = p.value*p.value*(3-2*p.value)
    const n = p.node, d = n.userData
    n.position.copy(p.pos)
    n.quaternion.copy(p.q)
    if(d.uhol!=null) n.rotateY(T.MathUtils.degToRad(d.uhol)*s)
    else if(d.os===0) n.translateX(d.vysuv*s)
    else n.translateZ(d.vysuv*s)
    if(p.value!==p.target) redraw()
  }
  renderer.render(scene,camera)
  if(!frame) lastTime = null
}

canvas.onpointerdown = e=>{
  if(e.button!==0) return
  cancelFlight()
  canvas.setPointerCapture(e.pointerId)
  pointers.set(e.pointerId,{x:e.clientX,y:e.clientY,x0:e.clientX,y0:e.clientY,tap:true})
  if(pointers.size>1) for(const p of pointers.values()) p.tap = false
}
canvas.onpointermove = e=>{
  const p = pointers.get(e.pointerId)
  if(!p) return
  const x = e.clientX,y = e.clientY
  if(Math.hypot(x-p.x0,y-p.y0)>5) p.tap = false
  if(!above && pointers.size===2) {
    const other = [...pointers.values()].find(v=>v!==p)
    zoom(camera.fov+(Math.hypot(p.x-other.x,p.y-other.y)-Math.hypot(x-other.x,y-other.y))*.18)
  } else if(!above && pointers.size===1 && !p.tap) {
    const scale = T.MathUtils.degToRad(camera.fov)/innerHeight
    camera.rotation.y += (x-p.x)*scale
    camera.rotation.x = clamp(camera.rotation.x+(y-p.y)*scale,-1.52,1.52)
    redraw()
  }
  p.x=x
  p.y=y
}
canvas.onpointerup = e=>{
  const p = pointers.get(e.pointerId)
  pointers.delete(e.pointerId)
  if(p?.tap && Math.hypot(e.clientX-p.x0,e.clientY-p.y0)<=5) pick(e.clientX,e.clientY)
}
canvas.onlostpointercapture = canvas.onpointercancel = e=>pointers.delete(e.pointerId)
canvas.addEventListener('wheel',e=>{
  if(above) return
  e.preventDefault()
  cancelFlight()
  zoom(camera.fov+e.deltaY*(e.deltaMode ? 2 : .04))
},{passive:false})
const pad = $('#stick')
pad.onpointerdown = e=>{
  cancelFlight()
  pad.setPointerCapture(e.pointerId)
  pad.onpointermove(e)
}
pad.onpointermove = e=>{
  if(!pad.hasPointerCapture(e.pointerId)) return
  const r = pad.getBoundingClientRect()
  stick.set(e.clientX-r.left-r.width/2,e.clientY-r.top-r.height/2).divideScalar(26).clampLength(0,1)
  pad.firstElementChild.style.transform = `translate(${stick.x*22}px,${stick.y*22}px)`
  redraw()
}
function resetInput() {
  pointers.clear()
  keys.clear()
  stick.set(0,0)
  pad.firstElementChild.style.transform = ''
}
pad.onlostpointercapture = pad.onpointercancel = pad.onpointerup = resetInput
window.addEventListener('blur',resetInput)
window.addEventListener('keydown',e=>{
  if($('#gallery').open) return
  if(e.key==='Escape') panel(false)
  if(above || e.target.matches('select') || e.altKey || e.ctrlKey || e.metaKey) return
  if(/^(Key[WASD]|Arrow(Up|Down|Left|Right))$/.test(e.code)) {
    e.preventDefault()
    cancelFlight()
    keys.add(e.code)
    redraw()
  }
})
window.addEventListener('keyup',e=>keys.delete(e.code))

function panel(show) {
  $('#prices').ariaExpanded = String(show)
  $('#panel').hidden = !show
  if(show) $('#close').focus()
  else if($('#panel').contains(document.activeElement)) $('#prices').focus()
}
$('#prices').onclick = ()=>panel($('#panel').hidden)
$('#close').onclick = ()=>panel(false)
$('#photos').onclick = ()=>{
  const code = $('#code').textContent, url = `./kolaze/${code}.webp?v=${data.verzie?.[code+'.webp'] || ''}`, img = $('#gallery img')
  $('#gname').textContent = `${code} ${$('#name').textContent}`
  $('#gallery a').href = url
  if(img.getAttribute('src')!==url) { img.removeAttribute('src'); img.src = url }
  img.alt = `Koláž návrhu ${code}: pohľady, pôdorys a zoznam nábytku`
  resetInput()
  $('#gallery').showModal()
}
$('#gclose').onclick = ()=>$('#gallery').close()
$('#gallery').onclick = e=>{ if(e.target===e.currentTarget) e.currentTarget.close() }
$('#day').onclick = ()=>{ if(night) { night=false; lighting() } }
$('#night').onclick = ()=>{ if(!night) { night=true; lighting() } }
$('#inside').onclick = ()=>view(Object.values(design.kamery)[0])
$('#above').onclick = overhead

function options(selector,items,value,select) {
  const el = typeof selector==='string' ? $(selector) : selector
  el.replaceChildren(...items.map(i=>new Option(i.nazov,i.id)))
  el.value = value
  el.onchange = ()=>{ select(el.value); el.blur() }
}
function choose(id,...ids) {
  const entry = entries.find(e=>e.id===id) || entries[0]
  id = entry.id
  design = data.navrhy[id]
  const groups = design.kombi || []
  const next = groups.map(({moznosti},i)=>moznosti.find(o=>o.id===ids[i]) || moznosti[0])
  const hash = '#'+[id,...next.map(o=>o?.id || '')].map(encodeURIComponent).join('.')
  if(location.hash!==hash) history.replaceState(null,'',hash)
  const initial = current!==entry
  const previous = choices
  if(!initial && next.every((o,i)=>o===previous[i])) return
  choices = next
  if(initial) {
    current = entry
    if(bundle) {
      for(const s of bundle.slots) {
        s.controller?.abort()
        dispose(s.model)
      }
      bundle.root.removeFromParent()
      bundle.cube.dispose()
    }
    bundle = roomBundle()
    updateParts()
    setup(entry)
    const base = {}
    bundle.slots.push(base)
    load(base,design.kombi ? id+'_zaklad' : id)
  }
  groups.forEach((group,i)=>{
    if(!initial && previous[i]===next[i]) return
    const option = next[i]
    if(initial) {
      const label = document.createElement('label'), menu = document.createElement('select')
      label.append(group.nazov,menu)
      $('#volby').append(label)
      bundle.slots.push({group,menu})
      menu.disabled = !option
      options(menu,group.moznosti,option?.id,v=>choose(id,...choices.map((o,j)=>j===i ? v : o?.id)))
    }
    if(!option) return
    const slot = bundle.slots[i+1]
    slot.menu.value = option.id
    if(group.farby) { // colour only, no model to load
      if(!initial) { lighting(); bundle.focus = slot; showChoice(slot) }
      return
    }
    if(!initial) bundle.focus = slot
    load(slot,id+'_'+group.id+'-'+option.id)
  })
  prices()
}
function setup({room,layout,id}) {
  $('#photos').hidden = !!design.kombi
  $('#kombi').hidden = !design.kombi
  $('#volby').replaceChildren()
  $('#kombi').open = innerWidth>740
  document.title = design.nazov+' · '+room.nazov
  options('#room',data.izby,room.id,v=>navigate(entries.find(e=>e.room.id===v).id))
  options('#layout',room.rozlozenia,layout.id,v=>navigate(room.rozlozenia.find(l=>l.id===v).navrhy[0]))
  options('#design',layout.navrhy.map(id=>({id,nazov:id+' · '+data.navrhy[id].nazov})),id,navigate)
  $('#code').textContent = id
  $('#name').textContent = design.nazov
  $('#note').textContent = design.pozn || ''
  $('#views').replaceChildren(...Object.entries(design.kamery).map(([name,pair])=>{
    const button = document.createElement('button')
    button.textContent = button.ariaLabel = name
    button.onclick = ()=>view(pair)
    return button
  }))
  const names = Object.keys(design.kamery)
  if(names.length>1) {
    const menu = document.createElement('select')
    menu.ariaLabel = 'Pohľady'
    menu.add(new Option('Pohľady',''))
    menu.options[0].disabled = true
    names.forEach(name=>menu.add(new Option(name,name)))
    menu.onchange = ()=>{
      view(design.kamery[menu.value])
      menu.selectedIndex = 0
      menu.blur()
    }
    $('#views').append(menu)
  }
  for(const [selector,step] of [['#prev',-1],['#next',1]]) {
    $(selector).disabled = entries.length<2
    $(selector).onclick = ()=>navigate(entries[(entries.indexOf(current)+step+entries.length)%entries.length].id)
  }
  view(Object.values(design.kamery)[0],false)
}
function prices() {
  const items = design.nabytok.concat(choices.flatMap(o=>o?.nabytok || []))
  const cents = items.reduce((sum,item)=>sum+(item.bez ? 0 : Math.round((item.e || 0)*100)),0)
  $('#sum').textContent = design.kombi ? (cents/100).toLocaleString('sk-SK',{
    minimumFractionDigits:2,maximumFractionDigits:2,useGrouping:true
  }).replace(/\s/g,' ')+' €' : design.cena
  $('ul').replaceChildren(...items.map(({n,c,u})=>{
    const row = document.createElement('li'), cost = document.createElement('span')
    if(/^https?:\/\//i.test(u)) {
      const link = document.createElement('a')
      Object.assign(link,{href:u,rel:'noopener',target:'_blank',textContent:n+' ↗'})
      row.append(link)
    } else row.append(n)
    cost.textContent = c
    row.append(cost)
    return row
  }))
}
function navigate(id) { location.hash = encodeURIComponent(id) }
function route() {
  choose(...location.hash.slice(1).split('.').map(value=>{
    try { return decodeURIComponent(value) }
    catch { return '' }
  }))
}
async function start() {
  $('#inside').disabled = $('#above').disabled = $('#open').disabled = true
  try {
    data = await (await fetch('./navrhy.json',{cache:'no-cache'})).json()
    entries = data.izby.flatMap(room=>room.rozlozenia.flatMap(layout=>layout.navrhy.map(id=>({room,layout,id}))))
    route()
    $('#inside').disabled = $('#above').disabled = false
    window.addEventListener('hashchange',route)
  } catch(e) {
    console.warn(e)
    error('Zoznam návrhov sa nepodarilo načítať.',()=>location.reload())
  }
}
resize()
lighting()
start()

