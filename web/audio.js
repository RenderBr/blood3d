// Web Audio host for a Blood AudioPlan. No context, media or network activity
// occurs when this module loads. Construct the host from a user action.
function audioCheck(ok,detail) {
  if (!ok) throw Error('blood3d audio: '+detail)
}
function audioNumber(n,min,max,label) {
  audioCheck(Number.isFinite(n) && n>=min && n<=max,label+' must be between '+min+' and '+max)
  return n
}

function audioVector(x,y,z) {
  const length=Math.hypot(x,y,z)
  audioCheck(Number.isFinite(length) && length>1e-9,'invalid orientation')
  return [x/length,y/length,z/length]
}
function audioPose(matrix,listener) {
  audioCheck(matrix?.length===16 && matrix.every(Number.isFinite),'expected a finite world matrix')
  // Blood uses column-major world matrices. Local +Z emits sound while the
  // listener faces -Z. Normalize after applying scale, then remove shear.
  const sign=listener?-1:1
  const forward=audioVector(matrix[8]*sign,matrix[9]*sign,matrix[10]*sign)
  const pose={position:Array.from(matrix.slice(12,15)),forward}
  if(listener) {
    const up=matrix.slice(4,7),dot=up.reduce((sum,x,i)=>sum+x*forward[i],0)
    pose.up=audioVector(...forward.map((x,i)=>up[i]-x*dot))
  }
  return pose
}
function audioCamera({view,eye}) {
  audioCheck(eye?.length===3 && eye.every(Number.isFinite) && view?.length===16,'supply camera eye and view')
  return {position:Array.from(eye),forward:audioVector(-view[2],-view[6],-view[10]),up:audioVector(view[1],view[5],view[9])}
}
function audioSetPose(node,{position,forward,up}) {
  if(!node.positionX) {
    node.setPosition(...position)
    node.setOrientation(...forward,...(up??[]))
    return
  }
  function set(key,xyz) {
    for(let i=0;i<3;i++) {
      const param=node[key+'XYZ'[i]]
      if(param.value!==Math.fround(xyz[i]))param.value=xyz[i]
    }
  }
  set('position',position)
  set(up?'forward':'orientation',forward)
  if(up)set('up',up)
}

// An eight-second, pitched, plucked bell phrase. Components share a short
// attack and different decay times. The tail reaches zero before wrapping.
function audioChime(ctx,hz,steps) {
  audioNumber(hz,30,2000,'tone_hz')
  audioCheck(steps.length>0 && steps.length<=16 && steps.every((n,i)=>Number.isInteger(n) && n>=0 && n<16 && (!i || n>steps[i-1])),'expected sorted steps from 0 to 15')
  const rate=24000,buffer=ctx.createBuffer(1,rate*8,rate),samples=buffer.getChannelData(0)
  for(const step of steps) {
    const offset=step*rate/2,end=Math.min(samples.length-offset,rate*2)
    for(let i=0;i<end;i++) {
      const t=i/rate,angle=t*hz*2*Math.PI,edge=Math.min(1,i/96,(end-i)/960)
      samples[offset+i]+=edge*(.38*Math.exp(-3*t)*Math.sin(angle)+.12*Math.exp(-5*t)*Math.sin(angle*2.01)
        +.06*Math.exp(-12*t)*Math.sin(angle*4.1))
    }
  }
  return buffer
}

export function createAudioScene(plan,{context,onEvent=()=>{},destination}={}) {
  const {listener='',fft_size=1024,sources}=plan
  audioCheck(Array.isArray(sources) && sources.length>0 && sources.length<=32,'expected 1–32 sources')
  audioCheck(Number.isInteger(fft_size) && fft_size>=32 && fft_size<=32768 && !(fft_size&(fft_size-1)),'invalid fft_size')
  audioNumber(plan.gain??.5,0,1,'gain')
  const ctx=context??new AudioContext()
  const offline=typeof ctx.startRendering==='function'
  const output=ctx.createGain(),analyser=ctx.createAnalyser()
  const cancellation=new AbortController()
  const tracks=new Map()
  let disposed=false,listenerPose
  const alive=()=>audioCheck(!disposed,'scene disposed')
  const emit=(id,type,detail='')=>onEvent({id,type,detail})
  const record=id=>{
    alive()
    audioCheck(tracks.has(id),'unknown source '+id)
    return tracks.get(id)
  }
  function filter(track,type,frequency) {
    audioCheck(['allpass','lowpass','highpass','bandpass'].includes(type),'unsupported filter')
    audioNumber(frequency,10,20000,'frequency')
    track.filter.type=type
    track.filter.frequency.value=frequency
  }
  function createTrack(s) {
    const {id,stream=false,url='',encoded='',tone_hz=0,steps=[0,4,8,12]}=s
    audioCheck(typeof id==='string' && id && !tracks.has(id),'duplicate or missing source ID')
    audioCheck(Number(!!url)+Number(!!encoded)+Number(!!tone_hz)===1 && (!stream || (url && !offline)),
      'choose one URL, embedded buffer or tone. Streams need a real-time context and URL')
    const t={id,node:s.node??'',stream,url,encoded,tone_hz,steps,offset:audioNumber(s.offset??0,0,86400,'offset'),
      rate:audioNumber(s.rate??1,.25,4,'rate'),looping:s.looping??false,status:'idle',error:null,revision:0,
      gain:ctx.createGain(),filter:ctx.createBiquadFilter(),meter:ctx.createAnalyser()}
    tracks.set(id,t)
    filter(t,s.filter??'allpass',s.frequency??1000)
    t.gain.gain.value=audioNumber(s.gain??1,0,1,'gain')
    t.meter.fftSize=fft_size
    t.filter.connect(t.gain).connect(t.meter)
    if(t.node) {
      const p=t.panner=ctx.createPanner()
      const model=s.distance_model??'inverse',panning=s.panning??'equalpower'
      audioCheck(['inverse','exponential','linear'].includes(model) && ['equalpower','HRTF'].includes(panning),'unsupported spatial model')
      p.distanceModel=model
      p.panningModel=panning
      p.refDistance=audioNumber(s.reference_m??1,.001,1e6,'reference_m')
      p.maxDistance=audioNumber(s.max_m??10000,p.refDistance,1e6,'max_m')
      audioCheck(p.maxDistance>p.refDistance,'max_m must exceed reference_m')
      p.rolloffFactor=audioNumber(s.rolloff??1,0,model==='linear'?1:10,'rolloff')
      p.coneInnerAngle=audioNumber(s.cone_inner??360,0,360,'cone_inner')
      p.coneOuterAngle=audioNumber(s.cone_outer??360,p.coneInnerAngle,360,'cone_outer')
      p.coneOuterGain=audioNumber(s.outer_gain??0,0,1,'outer_gain')
      t.meter.connect(p).connect(output)
    } else t.meter.connect(output)
  }
  function update(report,camera=report.camera) {
    alive()
    const matrices=new Map(report.objects.map(o=>[o.id,o.world]))
    const resolve=(id,isListener)=>{
      audioCheck(matrices.has(id),'unknown node '+id)
      return audioPose(matrices.get(id),isListener)
    }
    const next=listener?resolve(listener,true):audioCamera(camera)
    const poses=[]
    for(const t of tracks.values())if(t.panner)poses.push([t,resolve(t.node,false)])
    // Apply only after every node has resolved.
    audioSetPose(ctx.listener,next)
    listenerPose=next
    for(const [t,pose] of poses) {
      audioSetPose(t.panner,pose)
      t.pose=pose
    }
  }
  function duration(t) {
    const d=t.stream?t.media?.duration:t.buffer?.duration
    return Number.isFinite(d)&&d>0?d:null
  }
  function clamp(t,offset) {
    const d=duration(t)
    return !d?offset:t.looping?offset%d:Math.min(d,offset)
  }
  function position(t) {
    if(t.media?.readyState)return t.media.currentTime
    return clamp(t,t.offset+(t.status==='playing'?(ctx.currentTime-t.start)*t.rate:0))
  }
  function stopNode(t) {
    if(t.source) {
      t.source.onended=null
      t.source.stop()
      t.source.disconnect()
      t.source=null
    }
    t.media?.pause()
  }
  function fail(t,error) {
    if(!disposed && t.status!=='error') {
      stopNode(t)
      t.status='error'
      t.error=String(error.message??error)
      emit(t.id,'error',t.error)
    }
  }
  function ended(t) {
    if(disposed || t.status!=='playing')return
    t.status='ended'
    t.offset=duration(t)??0
    emit(t.id,'ended')
  }
  function loadStream(t) {
    const m=t.media=new Audio()
    m.crossOrigin='anonymous'
    m.preload='metadata'
    m.loop=t.looping
    m.playbackRate=t.rate
    m.onended=()=>ended(t)
    t.mediaNode=ctx.createMediaElementSource(m)
    t.mediaNode.connect(t.filter)
    return new Promise((resolve,reject)=>{
      t.reject=reject
      m.onerror=()=>{
        const error=Error('Cannot stream '+t.id+' (media error '+(m.error?.code??'unknown')+')')
        fail(t,error)
        reject(error)
      }
      m.onloadedmetadata=()=>{
        m.onloadedmetadata=null
        t.reject=null
        resolve()
      }
      m.src=t.url
      m.load()
    })
  }
  async function loadTrack(t) {
    t.status='loading'
    try {
      if(t.stream)await loadStream(t)
      else if(t.tone_hz)t.buffer=audioChime(ctx,t.tone_hz,t.steps)
      else {
        let bytes
        if(t.encoded) {
          audioCheck(t.encoded.length<=22369624,'embedded clip too large')
          bytes=Uint8Array.from(atob(t.encoded),c=>c.charCodeAt(0)).buffer
        } else {
          const response=await fetch(t.url,{signal:cancellation.signal})
          audioCheck(response.ok,'cannot fetch '+t.id+' ('+response.status+')')
          bytes=await response.arrayBuffer()
        }
        audioCheck(bytes.byteLength>0 && bytes.byteLength<=16777216,'expected a nonempty clip up to 16 MiB')
        t.buffer=await ctx.decodeAudioData(bytes)
      }
      alive()
      t.offset=clamp(t,t.offset)
      if(t.media)t.media.currentTime=t.offset
      t.status='ready'
      emit(t.id,'ready')
    } catch(error) { fail(t,error);throw error }
  }
  const loadOne=t=>t.pending??=loadTrack(t)
  function startBuffer(t) {
    const source=t.source=ctx.createBufferSource()
    source.buffer=t.buffer
    source.loop=t.looping
    source.playbackRate.value=t.rate
    source.connect(t.filter)
    source.onended=()=>{
      source.disconnect()
      if(t.source===source){t.source=null;ended(t)}
    }
    t.start=ctx.currentTime
    source.start(t.start,t.offset)
  }
  async function playOne(t) {
    if(t.status==='playing')return
    const rev=++t.revision
    await loadOne(t)
    alive()
    if(rev!==t.revision)return
    audioCheck(!t.error,t.error)
    audioCheck(!t.panner||t.pose,'update the listener and source transforms before playback')
    try {
      if(t.status==='ended' || t.offset===duration(t))t.offset=0
      t.status='playing'
      if(t.media) {
        t.media.currentTime=t.offset
        await t.media.play()
      } else startBuffer(t)
      if(t.revision===rev)emit(t.id,'playing')
    } catch(error) {
      if(t.revision!==rev)return
      fail(t,error)
      throw error
    }
  }
  function pauseOne(t) {
    t.revision++
    if(t.status!=='playing')return
    t.offset=position(t)
    t.status='paused'
    stopNode(t)
    emit(t.id,'paused')
  }
  function seekOne(t,value) {
    t.offset=clamp(t,audioNumber(value,0,86400,'offset'))
    if(t.media?.readyState)t.media.currentTime=t.offset
    else if(t.source){stopNode(t);startBuffer(t)}
    if(t.status==='ended')t.status='paused'
  }
  function select(id) {
    alive()
    return id===undefined?[...tracks.values()]:[record(id)]
  }
  function inspect() {
    return {state:disposed?'disposed':ctx.state,gain:output.gain.value,listener:listenerPose,
      sources:[...tracks.values()].map(t=>({id:t.id,node:t.node,status:t.status,error:t.error,
        stream:t.stream,offset:position(t),duration:duration(t),rate:t.rate,gain:t.gain.gain.value,
        looping:t.looping,filter:t.filter.type,frequency:t.filter.frequency.value,pose:t.pose}))}
  }
  function dispose() {
    if(disposed)return
    disposed=true
    cancellation.abort()
    for(const t of tracks.values()) {
      t.revision++
      stopNode(t)
      t.reject?.(Error('Audio stream disposed'))
      if(t.media) {
        t.media.onended=t.media.onerror=t.media.onloadedmetadata=null
        t.media.removeAttribute('src')
        t.media.load()
      }
      for(const node of [t.mediaNode,t.panner,t.gain,t.meter,t.filter])node?.disconnect()
      t.buffer=null
      t.media=null
      t.status='disposed'
    }
    output.disconnect()
    analyser.disconnect()
    if(!context && ctx.state!=='closed')return ctx.close()
  }
  try {
    analyser.fftSize=fft_size
    output.gain.value=plan.gain??.5
    output.connect(analyser).connect(destination??ctx.destination)
    for(const s of sources)createTrack(s)
  } catch(error){dispose();throw error}
  return {
    context:ctx,inspect,update,dispose,
    activate(){alive();return offline?Promise.resolve():ctx.resume()},
    suspend(){alive();audioCheck(!offline,'cannot suspend offline playback');return ctx.suspend()},
    load(id){return Promise.all(select(id).map(loadOne))},
    async play(id) {
      const selected=select(id)
      try {await Promise.all(selected.map(playOne))}
      catch(error){selected.forEach(pauseOne);throw error}
    },
    pause(id){select(id).forEach(pauseOne)},
    seek(seconds,id){for(const t of select(id))seekOne(t,seconds)},
    rate(value,id) {
      audioNumber(value,.25,4,'rate')
      for(const t of select(id)) {
        t.offset=position(t)
        t.start=ctx.currentTime
        t.rate=value
        if(t.media)t.media.playbackRate=value
        if(t.source)t.source.playbackRate.value=value
      }
    },
    loop(value,id) {
      audioCheck(typeof value==='boolean','expected a boolean loop flag')
      for(const t of select(id)) {
        t.offset=position(t)
        t.start=ctx.currentTime
        t.looping=value
        if(t.media)t.media.loop=value
        if(t.source)t.source.loop=value
      }
    },
    gain(value,id) {
      alive()
      const node=id===undefined?output:record(id).gain
      node.gain.value=audioNumber(value,0,1,'gain')
    },
    filter(type,hz,id){for(const t of select(id))filter(t,type,hz)},
    analyse(id,wave=false,target) {
      alive()
      const node=id===undefined?analyser:record(id).meter
      const length=wave?node.fftSize:node.frequencyBinCount
      const bytes=target??new Uint8Array(length)
      audioCheck(bytes instanceof Uint8Array && bytes.length===length,'invalid analyser buffer')
      if(wave)node.getByteTimeDomainData(bytes)
      else node.getByteFrequencyData(bytes)
      return bytes
    }
  }
}
