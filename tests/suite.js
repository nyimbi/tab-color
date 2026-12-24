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
  // An off-grid request that already clears the minimum must come back unchanged
  // and must not be described as an adjustment.
  const offgrid=T.findSafeAlpha('#F4ECD8','#3B2F1E','#FFFFFF',0.58,0.15,'multiply');
  ck('off-grid request kept exactly', offgrid.alpha===0.58 && offgrid.adjusted===false, JSON.stringify(offgrid));
  // When it does have to come down, it should land on the same 5% grid the slider
  // uses rather than on an arbitrary offset of the request.
  const lowered=T.findSafeAlpha('#1A1A1A','#666666','#FFFFFF',0.88,0.15,'normal');
  ck('lowered alpha snaps to the 5% grid', Math.round(lowered.alpha*100)%5===0 && lowered.adjusted===true, JSON.stringify(lowered));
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
        removeChild(c){this.children=this.children.filter(x=>x!==c);c.parentNode=null;c.isConnected=false;},
        attachShadow(){this.shadow={children:[],appendChild(c){this.children.push(c);}};return this.shadow;},
        querySelectorAll(){return[];},querySelector(){return null;}};
      return n;
    }
    const doc={documentElement:el('html'),head:el('head'),body:el('body'),createElement:el,
      getElementById(id){return nodes.filter(n=>n.id===id&&n.isConnected).pop()||null;},
      addEventListener(){},readyState:'complete',querySelector(){return null;}};
    doc.documentElement.appendChild(doc.head); doc.documentElement.appendChild(doc.body);
    return doc;
  }
  const css=(hex)=>{const n=parseInt(hex.slice(1),16);return 'rgb('+((n>>16)&255)+', '+((n>>8)&255)+', '+(n&255)+')';};
  function runContent(cfg,opts){
    opts=opts||{};
    const doc=makeDom(); const sent=[]; const listeners=[]; let gsCalls=0;
    const chrome={storage:{local:{get(k,cb){cb({tccConfig:cfg});}},onChanged:{addListener(){}}},
      runtime:{lastError:null,sendMessage(m,cb){
        if(m.type==='tcc:getTabStyle'){
          if(opts.noReply) return;
          const style=opts.manualList?(opts.manualList[gsCalls]||null):opts.manual;
          gsCalls++;
          const answer=()=>cb(style?{style:style}:null);
          if(opts.delay){ setTimeout(answer,opts.delay); return; }
          answer(); return;
        }
        sent.push(m); if(cb)cb(); },onMessage:{addListener(f){listeners.push(f);}}}};
    // getComputedStyle reflects our own !important fill while it is enabled, so a
    // probe that failed to account for it reports the fill back as the page.
    function getComputedStyle(){
      const sheet=doc.getElementById('tcc-page-style');
      if(sheet && !sheet.disabled){
        const bg=/background-color: (#[0-9a-f]{6})/i.exec(sheet.textContent);
        const fg=/[^-]color: (#[0-9a-f]{6})/i.exec(sheet.textContent);
        if(bg) return {backgroundColor:css(bg[1]), color:fg?css(fg[1]):'rgb(0, 0, 0)'};
      }
      return {backgroundColor:opts.pageBg||'rgb(255, 255, 255)',color:opts.pageFg||'rgb(0, 0, 0)'};
    }
    const ctx={document:doc,chrome,console,
      setInterval:()=>0, setTimeout:(fn,ms)=>setTimeout(fn,ms), clearTimeout:(t)=>clearTimeout(t),
      location:{href:opts.url||'https://e.com/'},
      getComputedStyle};
    ctx.window={addEventListener(){},location:ctx.location}; ctx.self=ctx;
    vm.createContext(ctx); vm.runInContext(read('shared.js'),ctx); vm.runInContext(read('content.js'),ctx);
    return {doc,sent,fire:(m,cb)=>listeners.forEach((f)=>f(m,{},cb||function(){}))};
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

  // A cold service worker can answer well after the fallback timer. The manual
  // colour must still win, instead of the discarded late reply leaving the
  // rule-driven paint on screen for the rest of the page's life.
  const manualRed={action:'apply',technique:'overlay',color:'#FF0000',opacity:0.5,blend:'normal',
    text:'#000000',textSpacing:false,reducedMotion:false,contrastGuard:false,tabStripSignal:false};
  const slow=(await (async()=>{
    const r=runContent(base,{delay:260,manual:manualRed}); await wait(190);
    const provisional=r.doc.getElementById('tcc-overlay-host').shadow.children[0].style.backgroundColor;
    await wait(220);
    return {r,provisional,bg:r.doc.getElementById('tcc-overlay-host').shadow.children[0].style.backgroundColor};
  })());
  ck('paints from rules before the worker wakes', /rgba\(244, 236, 216/.test(slow.provisional), slow.provisional);
  ck('late per-tab style corrects the paint', /rgba\(255, 0, 0/.test(slow.bg), slow.bg);
  const never=(await (async()=>{const r=runContent(base,{noReply:true}); await wait(250); return r;})());
  ck('silent worker still paints', !!never.doc.getElementById('tcc-overlay-host'));

  // The old single-flight guard swallowed a refresh issued while a worker call
  // was outstanding, and a superseded evaluate could still paint over the newer
  // one's decision. Both show up here: the page must end on green, the reply from
  // the discarded first evaluate must not be what is on screen.
  const raced=(await (async()=>{
    const cfg={...base,settings:{...base.settings,tabStripSignal:true}};
    const red={...manualRed,tabStripSignal:true};
    const green={...manualRed,color:'#00FF00',tabStripSignal:true};
    const r=runContent(cfg,{delay:120,manualList:[red,green]});
    await wait(60); r.fire({type:'tcc:refresh'});
    await wait(450);
    return {r,bg:r.doc.getElementById('tcc-overlay-host').shadow.children[0].style.backgroundColor};
  })());
  ck('a refresh during a pending worker call repaints', /rgba\(0, 255, 0/.test(raced.bg), raced.bg);
  ck('the stale evaluate reports nothing', raced.r.sent.length===1
    && raced.r.sent[0].style.color==='#00FF00',
    'colors='+JSON.stringify(raced.r.sent.map((m)=>m.style&&m.style.color)));

  // The contrast preview has to see what the guardrail sees, which means our own
  // !important fill must not be mistaken for the page underneath it.
  const probe=(await (async()=>{const r=runContent(base); await wait(60); let out=null;
    r.fire({type:'tcc:probePage'},(res)=>{out=res;}); return {r,out};})());
  ck('probe reports page colours', probe.out && probe.out.bg==='#ffffff' && probe.out.fg==='#000000',
    JSON.stringify(probe.out));
  ck('probe reports a clean sample', probe.out && probe.out.sampled===true && probe.out.partial===false);
  const filled=(await (async()=>{
    const r=runContent({...base,settings:{...base.settings,technique:'background',color:'#0000FF'}});
    await wait(60); let out=null; r.fire({type:'tcc:probePage'},(res)=>{out=res;});
    return {out, sheet:!!r.doc.getElementById('tcc-page-style')};})());
  ck('a fill was actually live for that probe', filled.sheet);
  ck('probe ignores our own fill', filled.out && filled.out.bg==='#ffffff' && filled.out.fg==='#000000',
    JSON.stringify(filled.out));

  const darkSample=(await (async()=>{const r=runContent(base,{pageBg:'rgb(20, 20, 30)',pageFg:'rgb(230, 230, 230)'});
    await wait(60); let out=null; r.fire({type:'tcc:probePage'},(res)=>{out=res;}); return out;})());
  ck('probe reports a dark page', darkSample && darkSample.bg==='#14141e' && darkSample.fg==='#e6e6e6',
    JSON.stringify(darkSample));

  // 1.4.12 is about making room for text, not relaying out the whole document.
  const spacing=(await (async()=>{
    const r=runContent({...base,settings:{...base.settings,textSpacing:true}}); await wait(60); return r;})())
    .doc.getElementById('tcc-a11y-style').textContent;
  ck('spacing leaves bare layout boxes alone', !/html\[data-tcc\] div/.test(spacing)
    && !/html\[data-tcc\] span/.test(spacing), spacing);
  ck('spacing still covers prose blocks', /html\[data-tcc\] p/.test(spacing)
    && /html\[data-tcc\] li/.test(spacing) && /blockquote/.test(spacing));
  ck('spacing honours the author opt-out', /data-tcc-spacing="off"/.test(spacing));
  ck('spacing still wins over the page', /!important/.test(spacing));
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
  { const b=runBg();
    b.L.message[0]({type:'tcc:setTabStyle',tabId:3,style:{color:'#333333'}},{},()=>{});
    b.L.message[0]({type:'tcc:setTabStyle',tabId:4,style:{color:'#444444'}},{},()=>{});
    await wait();
    ck('concurrent per-tab writes both land', !!(b.session.tabStyles['3']&&b.session.tabStyles['4']),
      JSON.stringify(b.session.tabStyles)); }
  { const b=runBg();
    b.L.message[0]({type:'tcc:setTabStyle',tabId:9,style:{color:'#FF0000',tabStripSignal:false}},{},()=>{});
    await wait();
    ck('no favicon dot unless the signal is on',
      !b.calls.executeScript.some(s=>s.func&&s.func.name==='decorateFavicon'),
      b.calls.executeScript.map(s=>s.func&&s.func.name).join(',')); }
  { const cfg={settings:{},favorites:['#f00'],rules:[],exclusions:[]};
    const b=runBg({local:{tccConfig:cfg},tabs:[{id:1,url:'https://e.com/'}]});
    b.L.command[0]('cycle'); b.L.command[0]('cycle'); await wait(60);
    ck('two quick presses advance two steps', b.session.tabStyles['1'].color==='#00FF00',
      b.session.tabStyles['1'].color); }
  { const b=runBg({local:{tccConfig:{settings:{},favorites:['#f00'],rules:[],exclusions:[]}},tabs:[{id:1,url:'chrome://x'}]});
    b.L.command[0]('cycle'); await wait();
    ck('cycle refused on a restricted page', !b.session.tabStyles||!b.session.tabStyles['1']); }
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
