// Consolidated regression suite for the tab_color extension.
const fs=require('fs'), vm=require('vm'), path=require('path');
const DIR=path.join(__dirname,'..');
const read=(f)=>fs.readFileSync(path.join(DIR,f),'utf8');
let pass=0, fail=0;
const ck=(l,c,x)=>{ if(c){pass++;} else {fail++;console.log('  FAIL '+l+(x?' :: '+x:''));} };
const wait=(ms=20)=>new Promise(r=>setTimeout(r,ms));

function loadTCC(src){ const c={}; vm.createContext(c); vm.runInContext(src,c); return c.TCC; }

(async()=>{
// ---------- shared ----------
{
  const T=loadTCC(read('shared.js'));
  ck('hex parse 6', T.hexToRgb('#FF8000').g===128);
  ck('hex parse 3', T.hexToRgb('#F80').g===136);
  ck('luminance white=1', Math.abs(T.relativeLuminance('#FFFFFF')-1)<1e-9);
  ck('contrast bw=21', Math.abs(T.contrastRatio('#000000','#FFFFFF')-21)<1e-9);
  ck('multiply keeps black black', T.multiplyBlend('#F4ECD8',1,'#000000')==='#000000');
  ck('multiply beats normal on sepia', T.effectiveContrast('#F4ECD8',0.55,'#000000','#FFFFFF','multiply') > T.effectiveContrast('#F4ECD8',0.55,'#000000','#FFFFFF','normal'));
  ck('domain subdomain', T.matchPattern('a.com','domain','https://x.a.com/'));
  ck('domain rejects suffix attack', !T.matchPattern('a.com','domain','https://a.com.evil.net/'));
  ck('host strips port', T.hostFromUrl('https://a.com:8080/x')==='a.com');
  ck('glob', T.matchPattern('*://*.a.com/*','glob','https://x.a.com/p'));
  ck('regex', T.matchPattern('^https://a\\.com/x','regex','https://a.com/x'));
  const ex=['*bank*','*.gov','*://*/*health*'];
  ck('exclude bank host', T.isExcluded(ex,'https://mybank.com/x'));
  ck('exclude gov host', T.isExcluded(ex,'https://irs.gov/x'));
  ck('exclude health path', T.isExcluded(ex,'https://e.com/health/x'));
  ck('exclude leaves normal site', !T.isExcluded(ex,'https://e.com/x'));
  ck('exclude ignores query-string gov', !T.isExcluded(ex,'https://e.com/s?q=gov'));
  const rules=[{name:'lo',pattern:'a.com',matchType:'domain',priority:0},
               {name:'hi',pattern:'a.com',matchType:'domain',priority:9}];
  ck('priority wins', T.pickRule(rules,'https://a.com/x').name==='hi');
  ck('domain beats glob', T.pickRule([{name:'g',pattern:'*://*.a.com/*',matchType:'glob',priority:0},
                                      {name:'d',pattern:'a.com',matchType:'domain',priority:0}],'https://x.a.com/').name==='d');
  ck('disabled skipped', T.pickRule([{pattern:'a.com',matchType:'domain',enabled:false}],'https://a.com')===null);
  ck('styleFrom background opacity 1', T.styleFrom(null,{technique:'background',color:'#0000FF'}).opacity===1);
  ck('sepia carries multiply', T.styleFrom({scheme:'sepia'},{}).blend==='multiply');
  const sav=T.findSafeAlpha('#1A1A1A','#666666','#FFFFFF',0.9,0.15,'normal');
  ck('savable case throttles and passes', sav.alpha<0.9 && sav.meetsMinimum===true, JSON.stringify(sav));
  const uns=T.findSafeAlpha('#808080','#808080','#808080',0.95,0.15,'normal');
  ck('unsavable case flagged', uns.meetsMinimum===false);
  const fine=T.findSafeAlpha('#F4ECD8','#3B2F1E','#FFFFFF',0.55,0.15,'multiply');
  ck('fine case untouched', fine.alpha===0.55 && fine.meetsMinimum===true);
  ck('group colour mapping', T.nearestGroupColor('#1A73E8')==='blue');
}

// ---------- content ----------
{
  function makeDom(){
    const nodes=[];
    function el(tag){
      const n={tagName:tag.toUpperCase(),id:'',style:{cssText:'',backgroundColor:'',mixBlendMode:'',removeProperty(k){delete this[k];}},
        attributes:{},children:[],parentNode:null,isConnected:true,textContent:'',
        setAttribute(k,v){this.attributes[k]=v;},getAttribute(k){return this.attributes[k];},removeAttribute(k){delete this.attributes[k];},
        appendChild(c){c.parentNode=this;this.children.push(c);nodes.push(c);return c;},
        removeChild(c){this.children=this.children.filter(x=>x!==c);c.parentNode=null;},
        attachShadow(){this.shadow={children:[],appendChild(c){this.children.push(c);}};return this.shadow;},
        querySelectorAll(){return[];},querySelector(){return null;}};
      return n;
    }
    const doc={documentElement:el('html'),head:el('head'),body:el('body'),createElement:el,
      getElementById(id){return nodes.find(n=>n.id===id)||null;},addEventListener(){},readyState:'complete'};
    doc.documentElement.appendChild(doc.head); doc.documentElement.appendChild(doc.body);
    return doc;
  }
  function runContent(cfg){
    const doc=makeDom(); const sent=[];
    const chrome={storage:{local:{get(k,cb){cb({tccConfig:cfg});}},onChanged:{addListener(){}}},
      runtime:{lastError:null,sendMessage(m,cb){
        if(m.type==='tcc:getTabStyle'){ if(cb) cb(null); return; }
        sent.push(m); if(cb)cb(); },onMessage:{addListener(){}}}};
    const ctx={document:doc,chrome,console,
      setInterval:()=>0, setTimeout:(fn,ms)=>setTimeout(fn,ms), clearTimeout:(t)=>clearTimeout(t),
      location:{href:'https://e.com/'},
      getComputedStyle:()=>({backgroundColor:'rgb(255, 255, 255)',color:'rgb(0, 0, 0)'})};
    ctx.window={addEventListener(){},location:ctx.location}; ctx.self=ctx;
    vm.createContext(ctx); vm.runInContext(read('shared.js'),ctx); vm.runInContext(read('content.js'),ctx);
    return {doc,sent};
  }
  const base={autoApply:true,settings:{technique:'overlay',scheme:'sepia',opacity:0.55,contrastGuard:true},rules:[],exclusions:[]};
  const {doc}=runContent(base); await wait(60);
  const host=doc.getElementById('tcc-overlay-host');
  ck('overlay host created', !!host);
  ck('overlay pointer-events none', /pointer-events:\s*none/.test(host.style.cssText));
  ck('overlay multiply blend', host.shadow.children[0].style.mixBlendMode==='multiply');
  ck('html marked', doc.documentElement.getAttribute('data-tcc')==='overlay');
  const bg=(await (async()=>{const r=runContent({...base,settings:{...base.settings,technique:'background',color:'#0000FF'}}); await wait(60); return r;})()).doc;
  ck('background style injected', !!bg.getElementById('tcc-page-style'));
  ck('background sets white text', /color: #FFFFFF !important/.test(bg.getElementById('tcc-page-style').textContent));
  const excl=(await (async()=>{const r=runContent({...base,exclusions:['e.com']}); await wait(60); return r;})()).doc;
  ck('excluded page untouched', !excl.getElementById('tcc-overlay-host'));
  ck('autoApply off untouched', !(await (async()=>{const r=runContent({...base,autoApply:false}); await wait(60); return r;})()).doc.getElementById('tcc-overlay-host'));
  const dim=(await (async()=>{const r=runContent({...base,rules:[{pattern:'e.com',matchType:'domain',enabled:true,priority:0,scheme:'dim'}]}); await wait(60); return r;})()).doc;
  ck('rule scheme applied', /rgba\(26, 26, 26/.test(dim.getElementById('tcc-overlay-host').shadow.children[0].style.backgroundColor));
  const a11y=(await (async()=>{const r=runContent({...base,settings:{...base.settings,textSpacing:true,reducedMotion:true}}); await wait(60); return r;})()).doc;
  ck('text spacing injected', !!a11y.getElementById('tcc-a11y-style'));
  ck('reduced motion injected', !!a11y.getElementById('tcc-motion-style'));
  ck('signal off sends nothing', runContent(base).sent.length===0);
  ck('signal on sends', runContent({...base,settings:{...base.settings,tabStripSignal:true}}).sent.length===1);
}

// ---------- background ----------
{
  function runBg(opts={}){
    const local={...(opts.local||{})}, session={...(opts.session||{})};
    const calls={executeScript:[],tabGroupsUpdate:[],sendMessage:[]};
    const L={installed:[],message:[],command:[],removed:[]};
    const pick=(s,k)=>{ if(Array.isArray(k)){const o={};k.forEach(x=>o[x]=s[x]);return o;} return {[k]:s[k]}; };
    const chrome={storage:{local:{get(k,cb){if(cb){cb(pick(local,k));return;}return Promise.resolve(pick(local,k));},set(o){Object.assign(local,o);return Promise.resolve();}},
      session:{get(k){return Promise.resolve(pick(session,k));},set(o){Object.assign(session,o);return Promise.resolve();},remove(k){delete session[k];return Promise.resolve();}}},
      runtime:{onInstalled:{addListener(f){L.installed.push(f);}},onMessage:{addListener(f){L.message.push(f);}}},
      tabs:{TAB_ID_NONE:-1,query(){return Promise.resolve(opts.tabs||[{id:1,url:'https://e.com/'}]);},
        get(id){return Promise.resolve((opts.tabs||[{id:1,groupId:-1}]).find(t=>t.id===id)||{id,groupId:-1});},
        sendMessage(id,m){calls.sendMessage.push({id,m});return Promise.resolve();},onRemoved:{addListener(f){L.removed.push(f);}}},
      tabGroups:{update(g,p){calls.tabGroupsUpdate.push({g,p});return Promise.resolve();}},
      scripting:{executeScript(s){calls.executeScript.push(s);return Promise.resolve([{result:{ok:true}}]);}},
      commands:{onCommand:{addListener(f){L.command.push(f);}}}};
    const ctx={chrome,console,importScripts:(f)=>vm.runInContext(read(f),ctx)}; ctx.self=ctx;
    vm.createContext(ctx); vm.runInContext(read('background.js'),ctx);
    return {calls,L,local,session};
  }
  { const b=runBg(); await b.L.installed[0](); await wait();
    ck('config installed', !!b.local.tccConfig);
    ck('default exclusions non-empty', b.local.tccConfig.exclusions.length>0);
    ck('demo rule disabled', b.local.tccConfig.rules.every(r=>r.enabled===false)); }
  { const b=runBg(); b.L.message[0]({type:'tcc:setTabStyle',tabId:7,style:{color:'#FF0000'}},{},()=>{}); await wait();
    ck('per-tab style stored', b.session.tabStyles['7'].color==='#FF0000'); }
  { const b=runBg({session:{tabStyles:{'7':{color:'#0F0'}}}});
    let out=null; b.L.message[0]({type:'tcc:getTabStyle'},{tab:{id:7}},(r)=>{out=r;}); await wait();
    ck('getTabStyle', out && out.style.color==='#0F0'); }
  { const b=runBg({session:{tabStyles:{'7':{c:1},'8':{c:2}}}}); b.L.removed[0](7); await wait();
    ck('tab close drops style', !b.session.tabStyles['7'] && !!b.session.tabStyles['8']); }
  { const b=runBg(); let threw=false;
    try{ b.L.message[0]({type:'tcc:setTabStyle',tabId:1,style:{color:'#f00'}},{},undefined); }catch(e){threw=true;}
    await wait(); ck('missing sendResponse safe', !threw); }
  { const b=runBg({tabs:[{id:1,groupId:5}]});
    b.L.message[0]({type:'tcc:applied',style:{color:'#1A73E8'},wantSignal:true},{tab:{id:1}},()=>{}); await wait();
    ck('group pill updated', b.calls.tabGroupsUpdate.length===1 && b.calls.tabGroupsUpdate[0].p.color==='blue');
    ck('favicon decorated', b.calls.executeScript.some(s=>s.func&&s.func.name==='decorateFavicon')); }
  { const b=runBg({tabs:[{id:1,groupId:-1}]});
    b.L.message[0]({type:'tcc:applied',style:{color:'#f00'},wantSignal:true},{tab:{id:1}},()=>{}); await wait();
    ck('ungrouped no pill', b.calls.tabGroupsUpdate.length===0); }
  { const b=runBg({local:{tccConfig:{settings:{},favorites:['#FF0000','#0000FF'],rules:[],exclusions:[]}},tabs:[{id:1,url:'https://e.com/'}]});
    await b.L.command[0]('favorite-2'); await wait();
    ck('favorite-2 command', b.session.tabStyles['1'].color==='#0000FF'); }
  { const b=runBg({local:{tccConfig:{settings:{},favorites:['#f00'],rules:[],exclusions:[]}},tabs:[{id:1,url:'https://e.com/'}]});
    await b.L.command[0]('cycle'); await wait(); const a=b.session.tabStyles['1'].color;
    await b.L.command[0]('cycle'); await wait(); const c=b.session.tabStyles['1'].color;
    ck('cycle advances', a!==c); ck('cycle starts at palette[0]', a==='#FF0000'); }
  { const b=runBg({local:{tccConfig:{settings:{},favorites:['#f00'],rules:[],exclusions:[]}},tabs:[{id:1,url:'chrome://x'}]});
    await b.L.command[0]('favorite-1'); await wait();
    ck('restricted command refused', !b.session.tabStyles || !b.session.tabStyles['1']); }
}

console.log(pass+' passed, '+fail+' failed');
process.exit(fail?1:0);
})();
