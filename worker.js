/* Isolate SQLite, pandas and user files in the browser. */
importScripts('./runtime/pyodide.js')
let py,fs,persistent=false,loaded=false
const sync=(read)=>new Promise((resolve,reject)=>fs.syncfs(read,(e)=>e?reject(e):resolve()))
async function bytes(name){
 const r=await fetch(name)
 if(!r.ok) throw Error('resource '+name+' '+r.status)
 return new Uint8Array(await r.arrayBuffer())
}
async function init(){
 const code=bytes('app.zip')
 py=await loadPyodide({indexURL:new URL('runtime/',self.location.href).href})
 fs=py.FS
 await py.loadPackage('sqlite3')
 fs.mkdirTree('/market')
 try{
   fs.mount(fs.filesystems.IDBFS,{},'/market')
   await sync(true)
   persistent=true
 }catch(e){postMessage({notice:'当前浏览器仅在本次访问保留数据'})}
 py.unpackArchive(await code,'zip',{extractDir:'/app'})
 py.runPython("import sys,os\nsys.path.insert(0,'/app')\nos.environ['DATADOC_HOME']='/market/studio'\nimport browser")
}
let start=init(), queue=Promise.resolve()
async function analytics(){
 if(loaded)return
 await Promise.all([py.loadPackage(['pandas','pillow']),...['et-xmlfile','openpyxl','charset-normalizer','reportlab'].map(async n=>{
  py.unpackArchive(await bytes('./runtime/'+n+'.zip'),'zip',{extractDir:'/app'})
 })])
 py.runPython("import importlib\nimportlib.invalidate_caches()\nimport analysis_core,openpyxl")
 loaded=true
}
async function plot(file){
 const {title,x,y,kind}=JSON.parse(fs.readFile(file,{encoding:'utf8'}))
 const canvas=new OffscreenCanvas(1516,778),ctx=canvas.getContext('2d')
 const left=163,W=1299,bottom=645,H=475
 ctx.fillStyle='#ffffff'
 ctx.fillRect(0,0,1516,778)
 ctx.fillStyle='#163f35'
 ctx.font='bold 32px "Microsoft YaHei",sans-serif'
 ctx.fillText(title,65,72,1390)
 const fmt=v=>v.toLocaleString('zh-CN',{maximumFractionDigits:2})
 const hi=Math.max(...y,0)||1,lo=Math.min(...y,0)
 const pos=v=>bottom-H*(v-lo)/(hi-lo)
 ctx.font='23px "Microsoft YaHei",sans-serif'
 for(let i=0;i<6;i++){
  const n=(hi-lo)*i/5+lo
  ctx.textAlign='right';ctx.fillStyle='#59726c'
  ctx.fillText(fmt(n),left-18,pos(n)+7,130)
  ctx.fillStyle='#e3ebe6';ctx.fillRect(left,pos(n),W,2)
 }
 let dx=W/Math.max(1,x.length)
 const coords=[]
 x.forEach((k,i)=>{
  const u=left+(i+.5)*dx,v=pos(y[i])
  coords.push([u,v])
  ctx.fillStyle='#247963'
  if(kind!=='line'){
   const w=dx*(kind==='hist'?.91:.58)
   ctx.fillRect(u-w/2,Math.min(pos(0),v),w,Math.abs(v-pos(0)))
  }
  ctx.fillStyle='#214639';ctx.textAlign='center'
  ctx.fillText(fmt(y[i]),u,v+(y[i]<0?28:-17),dx*.97)
  ctx.save();ctx.translate(u,bottom+55)
  if(k.length*23>dx-5){ctx.rotate(-.32);ctx.textAlign='right'}
  ctx.fillText(k.slice(0,15),0,0,Math.max(dx-6,161))
  ctx.restore()
 })
 if(kind==='line'){
  ctx.strokeStyle='#ab533c';ctx.lineWidth=5;ctx.beginPath()
  coords.forEach(([x,y],i)=>i?ctx.lineTo(x,y):ctx.moveTo(x,y))
  ctx.stroke()
  for(const [x,y] of coords){ctx.fillStyle='#ab533c';ctx.beginPath();ctx.arc(x,y,8,0,Math.PI*2);ctx.fill()}
 }
 const blob=await canvas.convertToBlob({type:'image/png'})
 fs.writeFile(file.replace(/\.plot$/,'.png'),new Uint8Array(await blob.arrayBuffer()))
 fs.unlink(file)
}
async function serve({id,path,body,writing,upload,studio,context}){
 await start
 const key=path.split('?')[0]
 if(['profile','desk/preview'].includes(key))await analytics()
 if(upload)fs.writeFile('/tmp/import',new Uint8Array(upload))
 const req=py.pyimport('browser')
 req.request.state.user.update(py.toPy(context))
 try {
 const [status,result]=JSON.parse(req.handle(path,JSON.stringify(body),writing,studio))
 if(status===200 && key==='profile'){
   for(const chart of JSON.parse(req.figures()))await plot(chart)
   req.finish()
 }
 if(persistent && (writing || key==='state')) await sync(false)
 if(result?._download){
    const buf=fs.readFile(result._download)
    postMessage({status,id,bytes:buf},[buf.buffer])
 } else postMessage({status,id,result})
 } finally {req.destroy()}
}
onmessage=({data})=>{
 queue=queue.then(()=>serve(data)).catch(e=>{
  console.error('MarketFlow worker',e.message)
  postMessage({id:data.id,status:503,result:{detail:'本地引擎未完成处理，请检查网络或文件格式后重试。'}})
 })
}
