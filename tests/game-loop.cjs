// Run after build-light with playwright-core and Chromium available.
const {chromium} = require('playwright-core')
const path = require('node:path')
;(async () => {
 const browser = await chromium.launch({executablePath:process.env.CHROMIUM})
 try {
  const page = await browser.newPage()
  await page.route('**/*', route => {
   const url = new URL(route.request().url())
   if(url.origin !== 'https://test.invalid') return route.abort()
   if(url.pathname === '/') return route.fulfill({contentType:'text/html',body:'<body></body>'})
   if(url.pathname === '/config.js') return route.fulfill({contentType:'application/javascript',body:'export default {}'})
   if(url.pathname.startsWith('/baseline/'))return route.fulfill({path:path.join(process.argv[5],url.pathname.slice(10))})
   return route.fulfill({path:path.join(process.argv[2] || "dist",url.pathname)})
  })
  await page.goto('https://test.invalid/')
  const cdp=await page.context().newCDPSession(page)
  await cdp.send('Performance.enable')
  const cpu=async()=> (await cdp.send('Performance.getMetrics')).metrics.find(m=>m.name==='TaskDuration').value
  await page.evaluate(async ([dense,policy])=>{
   const {StreamInput}=await import('/stream/input.js')
   const {ViewerApp}=await import('/viewer.js')
   const {VideoElementRenderer}=await import('/stream/video/video_element.js')
   const renderer=new VideoElementRenderer()
   await renderer.setup({width:1920,height:1080})
   const video=renderer.videoElement
   video.style.width='2560px'
   document.body.append(video)
   const input=new StreamInput()
   input.streamerSize=[1920,1080]
   input.setConfig({mouseMode:'relative'})
   let count=0,x=0
   const {WebRTCDataTransportChannel}=await import('/stream/transport/webrtc.js')
   // Isolate JS packet construction and queue dispatch from native SCTP.
   const sink=Object.assign(new EventTarget(),{readyState:'open',bufferedAmount:0,
    send:b=>{count++;x+=new DataView(b).getInt16(1)}})
   input.mouseRelative=new WebRTCDataTransportChannel('mouse_relative',sink)
   const rect=new DOMRect(0,0,2560,1440)
   for(let i=0;i<1000;i++)input.sendMouseMoveClientCoordinates(1,0,rect)
   const distance=x, packets=count
   const times=[]
   for(let j=0;j<15;j++){
    const start=performance.now()
    for(let i=0;i<20000;i++)input.sendMouseMoveClientCoordinates(4,0,rect)
    times.push((performance.now()-start)*50)
   }
   const viewer=Object.assign(Object.create(ViewerApp.prototype),{
    stream:{getVideoRenderer:()=>renderer,getInput:()=>input},
    sidebar:{getScreenKeyboard:()=>({isVisible:()=>false})},
    localTouchCursorDiv:document.createElement('div'),streamVideoTopOffsetPx:0
   })
   viewer.updateTouch=()=>viewer.onTouchUpdate()
   viewer.updateGamepads=()=>viewer.onGamepadUpdate()
   viewer.onTouchUpdate()
   viewer.onGamepadUpdate()
   const canvas=document.createElement('canvas')
   canvas.width=1920;canvas.height=1080
   const ctx=canvas.getContext('2d',{alpha:false})
   // High-detail synthetic patch exercises the encoder near its rate limit.
   const noise=document.createElement('canvas')
   noise.width=noise.height=1024
   const nc=noise.getContext('2d')
   const pixels=nc.createImageData(1024,1024)
   let seed=17
   for(let i=0;i<pixels.data.length;i+=4){
    seed=(Math.imul(seed,1664525)+1013904223)>>>0
    pixels.data[i]=pixels.data[i+1]=pixels.data[i+2]=seed>>>24
    pixels.data[i+3]=255
   }
   nc.putImageData(pixels,0,0)
   let frame=0, marker=0, serial=0, seen=0, last=null
   const sent=new Map(), causal=[], pacing=[], wire=[]
   const probe=document.createElement('canvas').getContext('2d',{willReadFrequently:true})
   function draw(){
    ctx.fillStyle='#224466';ctx.fillRect(0,0,1920,1080)
    ctx.fillStyle='#ccc';ctx.fillRect((frame++*17)%1600,100,320,880)
    if(dense)ctx.drawImage(noise,frame*131%512,frame*173%512,dense,dense,0,0,dense,dense)
    for(let i=0;i<8;i++){
     ctx.fillStyle=marker&(1<<i)?'#fff':'#000'
     ctx.fillRect(512+i*32,0,32,32)
    }
    requestAnimationFrame(draw)
   }
   draw()
   const a=new RTCPeerConnection({iceServers:[]}),b=new RTCPeerConnection({iceServers:[]})
   a.onicecandidate=e=>{if(e.candidate)b.addIceCandidate(e.candidate)}
   b.onicecandidate=e=>{if(e.candidate)a.addIceCandidate(e.candidate)}
   const dc=a.createDataChannel('mouse_relative',{ordered:false})
   dc.binaryType='arraybuffer'
   dc.onmessage=e=>{
    const id=new DataView(e.data).getInt16(3)
    if(sent.has(id)){marker=id;wire.push(performance.now()-sent.get(id))}
   }
   let channel
   b.ondatachannel=e=>{channel=new WebRTCDataTransportChannel('mouse_relative',e.channel)}
   b.ontrack=e=>{
    if(policy!=='auto'){
     e.receiver.jitterBufferTarget=0
     if('playoutDelayHint' in e.receiver)e.receiver.playoutDelayHint=0
    }
    renderer.setTrack(e.track)
   }
   const t=a.addTransceiver(canvas.captureStream(60).getVideoTracks()[0],{direction:'sendonly',sendEncodings:[{maxBitrate:10000000,maxFramerate:60}]})
   t.setCodecPreferences(RTCRtpSender.getCapabilities('video').codecs.filter(c=>c.mimeType==='video/H264'))
   await a.setLocalDescription(await a.createOffer())
   await b.setRemoteDescription(a.localDescription)
   await b.setLocalDescription(await b.createAnswer())
   // Request the initial and minimum encoder targets on this isolated peer only.
   const answer=b.localDescription.toJSON()
   if(dense > 0 && dense < 512)answer.sdp=answer.sdp.replace(/(a=fmtp:\d+ [^\r\n]*profile-level-id=[^\r\n]*)/g,'$1;x-google-start-bitrate=10000;x-google-min-bitrate=10000')
   await a.setRemoteDescription(answer)
   const params=t.sender.getParameters();params.degradationPreference="maintain-resolution";await t.sender.setParameters(params)
   await Promise.race([video.play(),new Promise((_,reject)=>setTimeout(()=>reject(Error('video timeout')),5000))])
   const display=[]
   function measure(now,m){
    if(m.receiveTime!=null)display.push(m.expectedDisplayTime-m.receiveTime)
    if(last!=null)pacing.push(m.expectedDisplayTime-last)
    last=m.expectedDisplayTime
    if(seen!==serial%255+1){
     probe.drawImage(video,512,0,256,32,0,0,256,32)
     const row=probe.getImageData(0,16,256,1).data
     let id=0
     for(let i=0;i<8;i++)if(row[(i*32+16)*4]>128)id|=1<<i
     if(id===serial%255+1 && id!==seen && sent.has(id) && m.expectedDisplayTime>=sent.get(id)){
      causal.push(m.expectedDisplayTime-sent.get(id));seen=id
     }
    }
    video.requestVideoFrameCallback(measure)
   }
   video.requestVideoFrameCallback(measure)
   const move={movementX:4,movementY:0,preventDefault(){},stopPropagation(){}}
   setInterval(()=>{for(let i=0;i<4;i++)viewer.onMouseMove(move)},4)
   const trigger={...move}
   setInterval(()=>{
    if(!channel)return
    const old=input.mouseRelative
    input.mouseRelative=channel
    trigger.movementY=(++serial%255+1)*4/3
    sent.set(serial%255+1,performance.now())
    viewer.onMouseMove(trigger)
    input.mouseRelative=old
   },125)
   window.sample=async()=>{
    const stats=await b.getStats()
    const r=[...stats.values()].find(r=>r.type==='inbound-rtp')
    const q=video.getVideoPlaybackQuality()
    return {serial,causal:causal.splice(0),wire:wire.splice(0),pacing:pacing.splice(0),decoded:r.framesDecoded,qp:r.qpSum,
     jitter:r.jitterBufferDelay,emitted:r.jitterBufferEmittedCount,decode:r.totalDecodeTime,rtcDrops:r.framesDropped,distance,packets,ns:times.sort((a,b)=>a-b)[7],codec:stats.get(r.codecId).mimeType,width:r.frameWidth,height:r.frameHeight,
     bytes:r.bytesReceived,frames:q.totalVideoFrames-q.droppedVideoFrames,drops:q.droppedVideoFrames,display:display.splice(0),time:performance.now()}
   }
  },[Number(process.argv[3] || 0),process.argv[4] || "zero"])
  if(process.argv[5])await page.evaluate(async()=>{
   const old=await import('/baseline/stream/input.js')
   const current=await import('/stream/input.js')
   const optimized=current.StreamInput.prototype.sendMouseMove
   window.choose=mode=>{current.StreamInput.prototype.sendMouseMove=mode==='A'?old.StreamInput.prototype.sendMouseMove:optimized}
  })
  await page.waitForTimeout(4000)
  // Paired runs keep the peer, encoder and decoder alive. The standalone
  // microbenchmark runs at startup only, so omit it from paired output.
  for(const mode of process.argv[5]?'BAABBA':'-'){
   if(process.argv[5]){
    await page.evaluate(m=>window.choose(m),mode)
    await page.waitForTimeout(500)
   }
   const start=await page.evaluate(()=>window.sample()),before=await cpu()
   await page.waitForTimeout(6000)
   const end=await page.evaluate(()=>window.sample()),elapsed=(end.time-start.time)/1000
   const {distance,packets,ns,codec,width,height,display}=end
   display.sort((a,b)=>a-b)
   const pct=a=>{
    if(!a.length)throw Error('no samples')
    a.sort((a,b)=>a-b)
    return [.5,.95].map(p=>+a[Math.ceil(p*a.length)-1].toFixed(3))
   }
   const delta=k=>end[k]-start[k]
   console.log(JSON.stringify({build:process.argv[5]?mode:process.argv[2],policy:process.argv[4]||'zero',
    display:pct(display),causal:pct(end.causal),wire:pct(end.wire),pacing:pct(end.pacing),samples:end.causal.length,markers:delta('serial'),
    jitterMs:1000*delta('jitter')/delta('emitted'),decodeMs:1000*delta('decode')/delta('decoded'),meanQp:delta('qp')/delta('decoded'),rtcDrops:delta('rtcDrops'),
    ...(process.argv[5]?{}:{distance,packets,ns}),codec,width,height,mbps:(end.bytes-start.bytes)*8/elapsed/1e6,
    fps:(end.frames-start.frames)/elapsed,drops:end.drops-start.drops,displayMs:display[Math.floor(display.length/2)],
    mainThreadPct:100*((await cpu())-before)/elapsed}))
  }
 } finally {await browser.close()}
})()
