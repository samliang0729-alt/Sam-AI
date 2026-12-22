const fs=require('node:fs'),{execFileSync:run}=require('node:child_process'),crypto=require('node:crypto'),assert=require('node:assert')
process.chdir(__dirname)
const git=(...args)=>run('git',args,{encoding:'utf8'}).trim()
const gh=(...args)=>run('gh',args,{encoding:'utf8'}).trim()
const repo=process.env.GITHUB_REPOSITORY
const api=p=>JSON.parse(gh('api','repos/'+repo+'/releases/'+p))
const rows=JSON.parse(fs.readFileSync('catalog.json'))
const queue='release-queue/batch.json'
const batch=fs.existsSync(queue)?JSON.parse(fs.readFileSync(queue)):null
const tmp=fs.mkdtempSync('/tmp/hb-')
const hash=p=>run('sha256sum',[p],{encoding:'utf8'}).split(' ')[0]
let releaseId,tag,assets=new Map(),num=0
function openRelease(){
 tag='hanbell-materials-'+String(++num).padStart(3,'0')
 if(!gh('release','list','--limit','1000','--json','tagName','--jq','.[].tagName').split('\n').includes(tag))
 gh('release','create',tag,'--target',git('rev-parse','HEAD'),'--latest=false','--title','HANBELL 教材 '+num,'--notes','6S / TPM / TOC 公開教材。請由知識庫依分類選取檔案。')
 const rel=api('tags/'+tag)
 releaseId=rel.id;assert(!rel.draft&&!rel.immutable)
 assets=new Map()
 for(let page=1;;page++){
 const list=api(rel.id+'/assets?per_page=100&page='+page)
 for(const a of list)assets.set(a.name,a)
 if(list.length<100)break
 }
}
function publish(x,p){
 const ext=x.name.split('.').pop().toLowerCase()
 assert(/^(pdf|docx?|xlsx?|pptx?|jpg|png|jpeg|webp|gif|txt|csv)$/.test(ext))
 const digest=hash(p),size=fs.statSync(p).size
 assert(size>0&&size<2147483648)
 const name=digest+'.'+ext
 if(!tag)openRelease()
 while(!assets.has(name)&&assets.size>=950)openRelease()
 if(!assets.has(name)){
 const dest=tmp+'/'+name
 fs.copyFileSync(p,dest)
 gh('release','upload',tag,dest)
 fs.unlinkSync(dest)
 const a=JSON.parse(gh('api', '--paginate','repos/'+repo+'/releases/'+releaseId+'/assets?per_page=100','--jq','.[] | select(.name=="'+name+'")'))
 assets.set(name,a)
 }
 const a=assets.get(name)
 assert(a.state==='uploaded'&&a.size===size&&a.digest==='sha256:'+digest)
 assert(a.browser_download_url==='https://github.com/'+repo+'/releases/download/'+tag+'/'+name)
 x.release=tag;x.file=name;x.size=size
 console.log(tag,name,size)
}
const old=new Set()
for(const x of rows)if(!x.release){
 assert(/^[a-f0-9]{40}$/.test(x.sha))
 const p='files/'+x.sha+'.'+x.name.split('.').pop().toLowerCase()
 assert(git('hash-object',p)===x.sha)
 publish(x,p);old.add(p)
}
if(batch){
 assert(/^hb-upload-[a-f0-9-]{36}$/.test(batch.ref))
 git('fetch','--depth=1','origin','refs/heads/'+batch.ref)
 assert(git('rev-parse','FETCH_HEAD')===batch.commit)
 for(const item of batch.items){
 const {parts,size,...x}=item
 const p=tmp+'/assembled'
 const fd=fs.openSync(p,'w')
 for(const part of parts){
 assert(/^\d+-\d+$/.test(part))
 run('git',['show','FETCH_HEAD:'+part],{stdio:['ignore',fd,'inherit']})
 }
 fs.closeSync(fd)
 assert(fs.statSync(p).size===size)
 x.sha=git('hash-object',p)
 publish(x,p)
 const index=rows.findIndex(y=>y.i===x.i&&y.t===x.t&&(y.step??([0,9].includes(y.i)?0:1))===(x.step??([0,9].includes(x.i)?0:1))&&y.name===x.name)
 if(index<0)rows.push(x);else rows[index]=x
 }
 fs.unlinkSync(queue)
 git('add','--',queue)
}
for(const p of old)git('rm','--',p)
fs.writeFileSync('catalog.json',JSON.stringify(rows))
git('add','catalog.json')
git('config','user.name','github-actions[bot]')
git('config','user.email','41898282+github-actions[bot]@users.noreply.github.com')
if(git('status','--porcelain','--','.')){
 git('commit','-m','Publish verified HANBELL Release assets and update catalog')
 git('push','origin','HEAD:main')
}
if(batch)git('push','--force-with-lease=refs/heads/'+batch.ref+':'+batch.commit,'origin',':refs/heads/'+batch.ref)
