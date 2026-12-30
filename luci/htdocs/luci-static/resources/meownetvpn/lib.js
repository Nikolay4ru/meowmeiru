'use strict';
'require baseclass';
'require view';
'require fs';
'require ui';
'require uci';
'require poll';

// pause ALL polling while the browser tab is hidden — LuCI's poll.js keeps
// hammering the router with exec chains from a backgrounded tab otherwise
document.addEventListener('visibilitychange', function(){
  if (document.hidden) poll.stop(); else poll.start();
});

/*
 * Shared helpers for the meownetvpn multi-page LuCI app.
 * Returned as a `baseclass` subclass (so `require` hands back the class, not an
 * auto-instantiated view) with a static `page()` that builds a view carrying all
 * these helpers. Each page does:
 *   'require meownetvpn.lib as lib';  return lib.page({ load, render });
 *
 * HOUSE RULE: every value that comes out of `meownetvpn` stdout is handed to E()
 * INSIDE AN ARRAY — E('b',{},[label]), never E('b',{},label). LuCI's dom.append()
 * escapes array children through createTextNode, but a BARE string child is
 * assigned straight to node.innerHTML. Group labels are free text, server labels
 * are copied verbatim out of the subscription YAML, and the self-check country
 * comes from ipinfo.io — so the bare form was an HTML-injection sink firing inside
 * a LuCI session whose rpcd login holds read/write '*'.
 */

var RX_COL = 'var(--mk-rx)', TX_COL = 'var(--mk-tx)';

// The only argv the health list's «Исправить» button is allowed to run. `meownetvpn`
// emits the fix command as the LAST field of a '|'-separated record, and a group
// label containing '|' used to shift a different word into that slot — see loadHealth().
var FIXES = { 'bypass on':1, 'restart':1, 'update':1 };

var CSS = `
/* The look is the theme's own: sections, tables, buttons, labels and inputs are the
   stock LuCI classes, so the pages follow Bootstrap, its dark mode and other themes.
   Only what LuCI has no class for is described here, all of it under .mk-page or
   with the mk- prefix. The state colours are picked for text contrast (4.5:1). */
:root{
  --mk-ok:#1a7f37; --mk-warn:#9a5b00; --mk-bad:#c62828; --mk-rx:#1976d2; --mk-tx:#eb6834;
  --mk-line:var(--border-color-medium,rgba(127,127,127,.28));
  --mk-soft:var(--background-color-medium,rgba(127,127,127,.07));
  --mk-face:var(--background-color-high,Canvas);
}
:root[data-darkmode="true"]{ --mk-ok:#4cc38a; --mk-warn:#e5b53a; --mk-bad:#f2867f; --mk-rx:#3987e5; --mk-tx:#d95926; }
@media (prefers-color-scheme: dark){
  :root:not([data-darkmode]){ --mk-ok:#4cc38a; --mk-warn:#e5b53a; --mk-bad:#f2867f; --mk-rx:#3987e5; --mk-tx:#d95926; }
}
.mk-up{color:var(--mk-ok);font-weight:bold}
.mk-warn{color:var(--mk-warn);font-weight:bold}
.mk-down{color:var(--mk-bad);font-weight:bold}
.mk-dim{opacity:.65;font-weight:normal}
.mk-hint{font-size:13px;line-height:18px;opacity:.75;margin:0 0 9px}
.mk-page .cbi-section.mk-panel{margin:0 0 24px}
.mk-page .table{margin-bottom:9px}
/* header */
.mk-head{display:flex;align-items:center;gap:10px;flex-wrap:wrap;margin:0 0 9px}
.mk-head h2{margin:0}
.mk-head .mk-ver{opacity:.65}
.mk-badge{margin-left:auto;display:inline-flex;align-items:center;gap:6px;font-weight:bold}
.mk-badge::before{content:"";width:9px;height:9px;border-radius:50%;background:currentColor}
.mk-badge.ok{color:var(--mk-ok)} .mk-badge.warn{color:var(--mk-warn)} .mk-badge.bad{color:var(--mk-bad)}
/* rows of buttons, command output */
.mk-act{margin:9px 0 0;display:flex;gap:6px;flex-wrap:wrap;align-items:center}
.mk-out{white-space:pre-wrap;word-break:break-word;font-family:monospace;font-size:12px;line-height:18px;
  background:var(--mk-soft);border:1px solid var(--mk-line);border-radius:3px;padding:8px 10px;margin:9px 0;
  max-height:240px;overflow:auto;display:none}
.mk-page textarea.mk-report{width:100%;height:260px;font-family:monospace;font-size:12px;margin-top:9px;box-sizing:border-box}
/* state block on the overview */
.mk-hero{display:flex;align-items:center;gap:12px 20px;flex-wrap:wrap;border:1px solid var(--mk-line);
  border-radius:4px;background:var(--mk-soft);padding:14px 16px;margin:0 0 9px}
.mk-hero-main{flex:1 1 260px;min-width:0}
.mk-hero .mk-act{margin:0}
.mk-state{font-size:20px;line-height:28px;font-weight:bold;display:flex;align-items:center;gap:10px}
.mk-state i{width:12px;height:12px;border-radius:50%;background:currentColor;flex:0 0 auto}
.mk-sub{margin:2px 0 0 22px;word-break:break-word}
.mk-kv td:first-child{width:33%}
.mk-kv b{font-weight:normal}
/* latency: a dot carries the grade, the number stays in the text colour */
.mk-pill{display:inline-flex;align-items:center;gap:6px;white-space:nowrap;font-variant-numeric:tabular-nums}
.mk-pill::before{content:"";width:8px;height:8px;border-radius:50%;background:currentColor;opacity:.35;flex:0 0 auto}
.mk-pill.ok::before{background:var(--mk-ok);opacity:1}
.mk-pill.warn::before{background:var(--mk-warn);opacity:1}
.mk-pill.bad::before{background:var(--mk-bad);opacity:1}
/* figures in a row */
.mk-kpis{display:grid;grid-template-columns:repeat(4,minmax(0,1fr));border-top:1px solid var(--mk-line);
  border-bottom:1px solid var(--mk-line);margin:0 0 9px}
.mk-kpi{padding:9px 10px}
.mk-kpi>span{display:block;opacity:.65}
.mk-kpi>b{display:block;font-size:18px;line-height:26px;white-space:nowrap}
/* checks */
.mk-checks details{border-top:1px solid var(--mk-line);border-bottom:1px solid var(--mk-line)}
.mk-checks summary{cursor:pointer;padding:10px;font-weight:bold}
.mk-chk{display:flex;align-items:center;gap:10px;padding:9px 10px;border-top:1px solid var(--mk-line)}
.mk-chk i{width:9px;height:9px;border-radius:50%;flex:0 0 auto;background:currentColor;opacity:.35}
.mk-chk.ok i{background:var(--mk-ok);opacity:1}
.mk-chk.warn i{background:var(--mk-warn);opacity:1}
.mk-chk.bad i{background:var(--mk-bad);opacity:1}
.mk-chk>span{flex:1 1 auto;min-width:0;word-break:break-word}
.mk-chk>b{flex:0 0 auto}
/* charts */
.mk-plot{position:relative;height:150px;border:1px solid var(--mk-line);border-radius:3px;overflow:hidden}
.mk-plot.low{height:90px}
.mk-plot svg{display:block;width:100%;height:100%}
.mk-plot .y{position:absolute;top:3px;left:6px;font-size:11px;line-height:14px;opacity:.65;pointer-events:none}
.mk-plot .x{position:absolute;top:0;bottom:0;width:1px;background:currentColor;opacity:.45;pointer-events:none;display:none}
.mk-plot .tip{position:absolute;top:6px;padding:4px 8px;border:1px solid var(--mk-line);border-radius:3px;
  background:var(--mk-face);font-size:12px;line-height:17px;white-space:nowrap;pointer-events:none;display:none}
.mk-axis{display:flex;justify-content:space-between;font-size:11px;line-height:18px;opacity:.65}
.mk-leg{display:flex;gap:4px 20px;flex-wrap:wrap;margin:2px 0 0}
.mk-leg span{display:inline-flex;align-items:center;gap:7px}
.mk-leg i,.mk-plot .tip i{width:10px;height:10px;border-radius:2px;display:inline-block;flex:0 0 auto}
.mk-plot .tip i{width:8px;height:8px;margin-right:5px}
/* one-line form: a site and what to do with it */
.mk-qa{display:flex;gap:6px;flex-wrap:wrap;align-items:center}
.mk-qa input{flex:1 1 260px;min-width:0}
.mk-ev td{vertical-align:top}
.mk-ev .t{white-space:nowrap}
.mk-scroll{max-height:380px;overflow:auto}
/* services as checkboxes in named groups */
.mk-grid{display:block;width:100%}
.mk-grid h5{margin:12px 0 4px;line-height:20px;font-size:13px}
.mk-grid h5:first-child{margin-top:0}
.mk-grid-in{display:grid;grid-template-columns:repeat(auto-fill,minmax(205px,1fr));gap:0 18px;border-top:1px solid var(--mk-line)}
.mk-grid label{display:flex;align-items:flex-start;gap:9px;padding:8px 4px;margin:0;cursor:pointer;float:none;width:auto;text-align:left}
.mk-grid label:hover{background:var(--mk-soft)}
.mk-grid input{flex:0 0 auto;margin:2px 0 0}
.mk-grid label>span{line-height:18px}
.mk-grid small{display:block;font-size:12px;line-height:16px;opacity:.65}
.mk-page .mk-wide>.cbi-value-field,.mk-page .cbi-value-field.mk-wide{margin-left:0}
/* long lists of domains and subnets: chips instead of a 210 px column */
.mk-page .cbi-dynlist{display:flex;flex-direction:row;flex-wrap:wrap;gap:6px;width:100%;max-width:none}
.mk-page .cbi-dynlist>.item{margin:0;flex:0 0 auto;max-width:100%}
.mk-page .cbi-dynlist>.add-item{flex:1 1 100%;max-width:400px}
.mk-page .cbi-section-actions{white-space:nowrap;width:auto}
.mk-page .cbi-section-actions>div{display:flex;justify-content:flex-end;gap:4px}
.mk-page .cbi-section-actions>div>*{flex:0 0 auto!important;margin:0}
.mk-page [data-name="sub_url"] input{width:100%;max-width:520px;box-sizing:border-box}
.mk-page .cbi-radio{display:flex;align-items:flex-start;gap:6px;height:auto;line-height:20px;margin:5px 0}
.mk-page .cbi-radio input{flex:0 0 auto;margin:3px 0 0}
.mk-page .cbi-radio>label{display:none}
.mk-page .cbi-radio+br{display:none}
/* own sub-pages keep readable on a phone */
@media (max-width:700px){
  .mk-kpis{grid-template-columns:repeat(2,minmax(0,1fr))}
  .mk-act button,.mk-qa button{flex:1 1 auto;min-height:40px}
  .mk-hero .mk-act{width:100%}
  .mk-qa input{flex:1 1 100%;min-height:40px}
  .mk-chk{flex-wrap:wrap}
  .mk-chk button{margin-left:19px;min-height:36px}
  .mk-page .cbi-section-actions>div>*{flex:1 1 auto!important}
  .mk-page table.mk-resp,.mk-page table.mk-resp tbody{display:block}
  .mk-page table.mk-resp tr.table-titles{display:none}
  .mk-page table.mk-resp tr{display:block;border-top:1px solid var(--mk-line);padding:6px 0}
  .mk-page table.mk-resp td{display:flex;justify-content:space-between;gap:14px;padding:3px 4px;border:0;
    width:auto;text-align:right;word-break:break-word}
  .mk-page table.mk-resp td::before{content:attr(data-label);opacity:.65;flex:0 0 auto;text-align:left}
  .mk-plot{height:120px}
}
`;


function fmtRate(bps){
  bps = bps || 0;
  if (bps >= 1048576) return (bps/1048576).toFixed(1)+' МБ/с';
  if (bps >= 1024)    return (bps/1024).toFixed(0)+' КБ/с';
  return Math.round(bps)+' Б/с';
}

function clock(ts, sec){
  var d=new Date(ts*1000), z=function(n){ return ('0'+n).slice(-2); };
  return z(d.getHours())+':'+z(d.getMinutes())+(sec?':'+z(d.getSeconds()):'');
}

// Labels are free text and subscriptions put '|' into them ("Финляндия|4.81TB|102D"),
// which is also the separator of every CLI record. The label is therefore never at a
// known index from the left: the fixed fields are counted from the END of the line.
// tail(line, n) -> [everything before the last n fields, field, field, …]
function tail(l, n){
  var f=l.split('|'); if(f.length<n+1) return null;
  return [f.slice(0,f.length-n).join('|')].concat(f.slice(f.length-n));
}

// Human names for the community lists — the raw ids (russia_inside, google_ai…)
// meant nothing to the people choosing them.
var LIST_INFO = {
  telegram:      ['Telegram',               'мессенджер и звонки'],
  meta:          ['Instagram, Facebook, WhatsApp', 'сервисы Meta'],
  twitter:       ['X (Twitter)',            ''],
  discord:       ['Discord',                'голос и чаты'],
  roblox:        ['Roblox',                 ''],
  youtube:       ['YouTube',                'видео и YouTube Music'],
  tiktok:        ['TikTok',                 ''],
  google_ai:     ['Google AI',              'Gemini и другие AI-сервисы Google'],
  google_play:   ['Google Play',            'магазин приложений'],
  hdrezka:       ['HDrezka',                ''],
  russia_inside: ['Заблокированное в России','большой список заблокированных сайтов'],
  russia_outside:['Российские сервисы из-за рубежа','для тех, кто за границей'],
  geoblock:      ['Сервисы с геоблоком',    'те, что сами не пускают из России'],
  block:         ['Прочие блокировки',      ''],
  anime:         ['Аниме-сайты',            ''],
  news:          ['Новостные сайты',        ''],
  porn:          ['Сайты для взрослых',     ''],
  cloudflare:    ['Сети Cloudflare',        'целиком — много лишнего трафика'],
  hetzner:       ['Сети Hetzner',           'хостинг целиком'],
  digitalocean:  ['Сети DigitalOcean',      'хостинг целиком'],
  phasmophobia:  ['Phasmophobia',           'вход в игру и голос (Photon, Vivox)']
};

var Base = baseclass.extend({
  CSS: CSS,
  LIST_INFO: LIST_INFO,
  buf: [],
  MAXPTS: 1200,
  pingMap: {},
  // real latency THROUGH each server (`urltest`): sec -> ms or '—'
  utMap: {},
  utMeta: {},
  utNote: {},

  // Load uci plus everything the first paint needs, in one exec: `ui-load` prints
  // "@@name" and that section's text. Each separate exec is an rpcd round trip and
  // a fresh shell on the router, and a page used to make five to seven.
  loadBase: function(){
    var self=this;
    return Promise.all([
      uci.load('meownetvpn'),
      fs.exec('/usr/bin/meownetvpn',['ui-load']).catch(function(){ return {stdout:''}; })
    ]).then(function(res){
      var sec={}, cur='';
      ((res[1]&&res[1].stdout)||'').split('\n').forEach(function(l){
        if(l.slice(0,2)==='@@'){ cur=l.slice(2); sec[cur]=[]; } else if(cur) sec[cur].push(l); });
      var txt=function(k){ return (sec[k]||[]).join('\n').trim(); };
      self.pingMap={};
      txt('pingcache').split('\n').forEach(function(l){
        // sid|label|address|ms[|active]
        var f=l.split('|'), n=f.length; if(!f[0]||n<4) return;
        self.pingMap[f[0]]=(n>4 && /^[01]$/.test(f[n-1])) ? f[n-2] : f[n-1]; });
      self.parseUrltest(txt('urltest'));
      self._hist=txt('history'); self._pingHist=txt('pinghist');
      self._pre=txt('status') ? { t:Date.now(), out:txt('status') } : null;
      return res;
    });
  },

  // What may change the server without a person asking. Routers set up before this
  // option existed have only the two old switches; same rule as server_mode() in
  // the CLI, the watchdog and init.d.
  serverMode: function(){
    var g=function(k){ return uci.get('meownetvpn','settings',k); }, m=g('server_mode');
    if(m==='stable'||m==='fixed'||m==='fast') return m;
    return g('auto_best')==='1' ? 'fast' : (g('failover')==='0' ? 'fixed' : 'stable');
  },

  // "#ts=<epoch>|state=running|done=N|total=M" then "<sec>|<label>|<ms|—>|<note>"
  parseUrltest: function(text){
    var self=this; self.utMap={}; self.utMeta={}; self.utNote={};
    (text||'').trim().split('\n').forEach(function(l){
      if(l.charAt(0)==='#'){
        l.slice(1).split('|').forEach(function(kv){ var i=kv.indexOf('='); if(i>0) self.utMeta[kv.slice(0,i)]=kv.slice(i+1); });
      } else { var f=l.split('|'), n=f.length;
        if(f[0]&&n>=4){ self.utMap[f[0]]=f[n-2]; self.utNote[f[0]]=f[n-1]; } }
    });
  },

  // one line under the button: when the numbers were taken, or how far a run is
  utText: function(){
    var m=this.utMeta;
    if(!m.ts) return 'Задержка ещё не измерялась. Нажмите «Проверить серверы».';
    if(m.state==='running') return 'Проверяю серверы: '+(m.done||0)+' из '+(m.total||'?')+'…';
    var self=this, ago=Math.max(0,Math.round((Date.now()/1000-m.ts)/60));
    var bad=Object.keys(this.utNote).filter(function(k){ return self.utFailed(k); }).length;
    return 'Проверено в '+clock(+m.ts)+' ('+(ago<1?'только что':ago<120?ago+' мин назад':Math.round(ago/60)+' ч назад')+').'+
      (bad?' Не ответили: '+bad+'.':'');
  },

  // the last urltest said this server did not pass a request at all
  utFailed: function(sec){ return /no answer/.test(this.utNote[sec]||''); },
  // what the «Через сервер» table cell shows: ms, «нет ответа» or —
  utCell: function(sec){ var v=this.utMap[sec];
    return (v&&v!=='—') ? v : (this.utFailed(sec) ? 'нет ответа' : '—'); },

  srvLabel: function(sec, base){
    var rt=this.utMap[sec], ms=this.pingMap[sec];
    base=this.shortName(base);
    if(rt && rt!=='—') return base+' · '+rt+' мс';
    return base + (ms && ms!=='—' ? ' · до входа '+ms+' мс' : '');
  },

  // "🇫🇮 Финляндия-81|📊4.81TB|⏳102D" -> the name; the rest is quota and expiry
  shortName: function(label){ return String(label||'').split('|')[0].trim(); },
  labelNode: function(label){
    var p=String(label||'').split('|').map(function(x){ return x.trim(); }).filter(Boolean);
    return E('span',{},[ E('b',{},[p[0]||'—']) ].concat(p.length>1 ? [ E('br'), E('small',{'class':'mk-dim'},[p.slice(1).join(' · ')]) ] : []));
  },

  // fs.exec resolves with {code,stdout,stderr} whatever the command returned, and
  // rejects when rpcd denies the call. Both used to be thrown away: a `sub` that
  // exited 1 was indistinguishable from a successful import, and a missing ubus
  // ACL rendered as blank tables with no error anywhere. run() keeps the code for
  // callers that must branch on it; exec() keeps the plain-text contract everything
  // else expects but no longer hides a failure.
  run: function(args){ return fs.exec('/usr/bin/meownetvpn', args)
    .then(function(r){ return { code:(r.code|0), out:(r.stdout||'')+(r.stderr||'') }; })
    .catch(function(e){ return { code:-1, out:'[RPC error: '+((e&&e.message)||e)+']' }; }); },

  exec: function(args){ return this.run(args).then(function(r){
    return r.code ? (r.out+'\n[exit '+r.code+']') : r.out; }); },

  parse: function(t){ var o={}; (t||'').split('\n').forEach(function(l){
    var i=l.indexOf(':'); if(i>0) o[l.slice(0,i).trim()]=l.slice(i+1).trim(); }); return o; },

  pingClass: function(ms, kind){
    var n=parseInt(ms); if(isNaN(n)) return 'mk-down';
    var g=(kind==='tun')?200:60, y=(kind==='tun')?400:120;
    return n<=g ? 'mk-up' : (n<=y ? 'mk-warn' : 'mk-down');
  },

  // a latency cell of the servers table; kind 'rt' = through the server, 'net' = to
  // the entry. paintLatency() refills every such cell from the maps, so a finished
  // measurement shows up without re-rendering the form
  latFill: function(node, sid, kind){
    node.innerHTML='';
    var rt=(kind==='rt'), wait=rt && this.utMeta.state==='running' && this.utMap[sid]==null;
    node.appendChild(wait ? E('span',{'class':'mk-dim'},['проверяю…'])
      : this.latPill(rt?this.utMap[sid]:this.pingMap[sid], kind, '', rt&&this.utFailed(sid)));
    return node;
  },
  latCell: function(sid, kind){ return this.latFill(E('span',{'data-lat':kind,'data-lat-sid':sid}), sid, kind); },
  paintLatency: function(){
    var self=this;
    document.querySelectorAll('[data-lat]').forEach(function(n){
      self.latFill(n, n.getAttribute('data-lat-sid'), n.getAttribute('data-lat')); });
  },

  // modal yes/no in the theme's own style; resolves to true only on the confirm button
  confirmBox: function(title, text, ok, danger){
    return new Promise(function(resolve){
      var done=function(v){ return function(){ ui.hideModal(); resolve(v); }; };
      ui.showModal(title,[
        E('p',{},[text]),
        E('div',{'class':'button-row'},[
          E('button',{'class':'btn cbi-button',click:done(false)},[_('Отмена')]), ' ',
          E('button',{'class':'btn cbi-button '+(danger?'cbi-button-negative':'cbi-button-positive')+' important',click:done(true)},[ok])
        ])
      ]);
    });
  },

  // LuCI is served over plain http, where navigator.clipboard does not exist: the old
  // selection command still works there. Resolves to whether the text really was copied
  copyText: function(node){
    try{ if(navigator.clipboard && window.isSecureContext)
      return navigator.clipboard.writeText(node.value).then(function(){ return true; },function(){ return false; }); }catch(e){}
    try{ node.focus(); node.select(); return Promise.resolve(!!document.execCommand('copy')); }
    catch(e){ return Promise.resolve(false); }
  },

  // poll a background `urltest start` until it finishes (or 3 min), repainting as
  // each server lands; resolves so the button leaves its busy state
  pollUrltest: function(stateEl){
    var self=this, t0=Date.now();
    return new Promise(function(resolve){
      var tick=function(){
        self.run(['urltest','status']).then(function(r){
          if(!r.code) self.parseUrltest(r.out);   // a lost poll must not wipe the numbers
          if(stateEl) stateEl.textContent=self.utText();
          self.paintLatency();
          if(self.utMeta.state==='done' || Date.now()-t0>180000) resolve(null);
          else setTimeout(tick,1500);
        });
      };
      setTimeout(tick,800);
    });
  },

  // URLs of our own LuCI files exactly as luci.js requests them. The ?v= it adds
  // is the LuCI build, which an update of this module does not change, and
  // uhttpd sends no Cache-Control: browsers kept running the old pages after an
  // update (heuristic caching), and only an incognito window showed the new ones.
  assetUrls: function(){
    var env=(window.L&&L.env)||{}, base=env.base_url||'/luci-static/resources',
        v=env.resource_version?'?v='+env.resource_version:'';
    return ['meownetvpn/lib','view/meownetvpn/overview','view/meownetvpn/servers',
      'view/meownetvpn/routing','view/meownetvpn/settings','view/meownetvpn/diagnostics']
      .map(function(p){ return base+'/'+p+'.js'+v; });
  },

  // replace the browser's cached copies with what the router serves now
  refreshAssets: function(){
    if(!window.fetch) return Promise.resolve();
    return Promise.all(this.assetUrls().map(function(u){
      return fetch(u,{cache:'reload',credentials:'same-origin'}).catch(function(){}); }));
  },

  // once per tab: if the router has newer copies than the cache this page was
  // built from (an update made elsewhere), refresh them and reload once
  checkStale: function(){
    var self=this;
    try{ if(!window.fetch || sessionStorage.getItem('mk-fresh')) return; sessionStorage.setItem('mk-fresh','1'); }
    catch(e){ return; }
    var etag=function(u,mode){ return fetch(u,{cache:mode,credentials:'same-origin'})
      .then(function(r){ return r.headers.get('ETag')||''; }).catch(function(){ return ''; }); };
    return Promise.all(self.assetUrls().map(function(u){
      return etag(u,'force-cache').then(function(a){ return etag(u,'no-cache').then(function(b){
        return !!(a && b && a!==b); }); }); }))
      .then(function(r){ if(r.indexOf(true)>=0) location.reload(); });
  },

  // follow a background `self-update start`: the current step, then a cache refresh
  // and a reload — or the log when it failed
  pollSelfUpdate: function(stateEl, outEl){
    var self=this, t0=Date.now();
    var say=function(cls,txt){ stateEl.innerHTML=''; stateEl.appendChild(E('b',{'class':cls},[' '+txt])); };
    return new Promise(function(resolve){
      var tick=function(){
        self.run(['self-update','status']).then(function(r){
          // rpcd reloads itself during the install: a failed poll or two is expected
          var log=r.code===0?r.out:'', st=(log.match(/^status: (\w+)/m)||[])[1];
          var steps=log.match(/^step: \w+/mg)||[], step=steps.length?steps[steps.length-1].slice(6):'';
          var cnt=(log.match(/\[\d+\/\d+\]/g)||[]).pop();
          if(log && outEl){ outEl.style.display='block'; outEl.textContent=log; }
          if(st==='done'){
            say('mk-up',_('обновлено, перезагружаю страницу…'));
            return self.refreshAssets().then(function(){
              try{ sessionStorage.removeItem('mk-fresh'); }catch(e){}
              setTimeout(function(){ location.reload(); }, 1500); resolve(null); });
          }
          if(st==='failed'){ say('mk-down',_('обновление не удалось — причина в журнале ниже')); return resolve(null); }
          if(Date.now()-t0>300000){ say('mk-down',_('обновление идёт дольше 5 минут — смотрите журнал ниже')); return resolve(null); }
          say('mk-warn', step==='download' ? _('скачиваю файлы')+(cnt?' '+cnt.replace(/\[(\d+)\/(\d+)\]/,'$1 из $2'):'')+'…'
            : step==='check' ? _('проверяю файлы…') : step==='install' ? _('устанавливаю…')
            : step==='restart' ? _('перезапускаю туннель (несколько секунд)…') : _('запускаю обновление…'));
          setTimeout(tick,1500);
        });
      };
      setTimeout(tick,800);
    });
  },

  fmtBytes: function(n){ n=+n||0;
    if(n>=1073741824) return (n/1073741824).toFixed(2)+' ГБ';
    if(n>=1048576)    return (n/1048576).toFixed(1)+' МБ';
    if(n>=1024)       return (n/1024).toFixed(0)+' КБ';
    return n+' Б'; },

  mkBtn: function(key, cls, label, fn, out){
    var self=this;
    var b=E('button',{'class':'btn cbi-button '+cls, click: ui.createHandlerFn(self,function(){
      b._busy=true; b.setAttribute('disabled',''); var orig=b.textContent; b.textContent=label+'…';
      self._pre=null;   // the action changes the state the page was loaded with
      return fn().then(function(txt){ if(out && txt!=null){ out.textContent=txt; out.style.display=String(txt).trim()?'block':'none'; } })
        .finally(function(){ b._busy=false; b.textContent=orig; self.refreshStatus(); });
    })}, [label]);
    (this._btns=this._btns||{})[key]=b; return b;
  },

  _setBtn: function(k, disabled){
    var b=this._btns&&this._btns[k]; if(!b||b._busy) return;
    if(disabled) b.setAttribute('disabled',''); else b.removeAttribute('disabled');
  },

  // start and stop never make sense together: show the one that does
  _showBtn: function(k, on){ var b=this._btns&&this._btns[k]; if(b) b.style.display=on?'':'none'; },

  row: function(label, valNode){
    return E('tr',{'class':'tr'},[ E('td',{'class':'td left','data-label':label},[label]), E('td',{'class':'td left'},[valNode]) ]);
  },

  // Line chart with a crosshair. pts = [[epoch, value per series…], …], x is real time:
  // the seed is one point a minute and live points come every 5 s, so spacing by index
  // would stretch the last minutes. Only numbers and our own names reach innerHTML.
  chart: function(host, series, pts, fmt, low){
    var c=host._c;
    if(!c){
      c=host._c={ svg:E('div',{style:'height:100%'}), y:E('div',{'class':'y'}), x:E('div',{'class':'x'}), tip:E('div',{'class':'tip'}),
                  from:E('span'), to:E('span') };
      c.plot=E('div',{'class':'mk-plot'+(low?' low':'')},[c.svg,c.y,c.x,c.tip]);
      host.appendChild(c.plot); host.appendChild(E('div',{'class':'mk-axis'},[c.from,c.to]));
      var hide=function(){ c.x.style.display=c.tip.style.display='none'; };
      c.plot.addEventListener('pointerleave',hide);
      c.plot.addEventListener('pointermove',function(ev){
        var r=c.plot.getBoundingClientRect(), p=c.pts; if(!p||p.length<2) return hide();
        var at=c.t0+(ev.clientX-r.left)/r.width*(c.t1-c.t0), best=p[0];
        p.forEach(function(q){ if(Math.abs(q[0]-at)<Math.abs(best[0]-at)) best=q; });
        var x=(best[0]-c.t0)/(c.t1-c.t0)*r.width;
        c.x.style.display=c.tip.style.display='block'; c.x.style.left=x+'px';
        c.tip.innerHTML=clock(best[0],true)+c.series.map(function(s,i){
          return '<br><i style="background:'+s.col+'"></i>'+s.name+' <b>'+c.fmt(best[i+1])+'</b>'; }).join('');
        var w=c.tip.offsetWidth; c.tip.style.left=Math.max(4,(x+w+16>r.width)?x-w-10:x+10)+'px';
      });
    }
    var W=600, H=low?90:150, top=20, max=1;
    pts.forEach(function(p){ for(var i=1;i<p.length;i++) if(p[i]>max) max=p[i]; });
    c.pts=pts; c.series=series; c.fmt=fmt;
    c.t0=pts.length?pts[0][0]:0; c.t1=pts.length?pts[pts.length-1][0]:1; if(c.t1<=c.t0) c.t1=c.t0+1;
    var X=function(t){ return ((t-c.t0)/(c.t1-c.t0)*W).toFixed(1); }, Y=function(v){ return (H-1-v/max*(H-top)).toFixed(1); };
    var svg='<svg viewBox="0 0 '+W+' '+H+'" preserveAspectRatio="none" aria-hidden="true">';
    [top,(H+top)/2].forEach(function(y){
      svg+='<line x1="0" x2="'+W+'" y1="'+y+'" y2="'+y+'" stroke="currentColor" stroke-opacity=".12" vector-effect="non-scaling-stroke"/>'; });
    if(pts.length>1) series.forEach(function(s,i){
      var d=''; pts.forEach(function(p,k){ d+=(k?'L':'M')+X(p[0])+' '+Y(p[i+1]); });
      svg+='<path d="'+d+'L'+W+' '+H+'L0 '+H+'Z" fill="'+s.col+'" fill-opacity=".1"/>'
        +'<path d="'+d+'" fill="none" stroke="'+s.col+'" stroke-width="2" stroke-linejoin="round" vector-effect="non-scaling-stroke"/>'; });
    c.svg.innerHTML=svg+'</svg>';
    c.y.textContent=pts.length>1 ? fmt(max) : _('данные накапливаются…');
    c.from.textContent=pts.length>1?clock(c.t0):''; c.to.textContent=pts.length>1?clock(c.t1):'';
  },

  // "epoch,rx,tx" lines of the router's own history: the chart is not empty on open
  seedTraffic: function(){
    this.buf=(this._hist||'').split('\n').map(function(l){ return l.split(',').map(Number); })
      .filter(function(f){ return f.length>=3 && f[0]>0 && !isNaN(f[1]) && !isNaN(f[2]); })
      .map(function(f){ return [f[0],f[1],f[2]]; });
    this.drawChart();
  },

  drawChart: function(){
    if(!this._svg) return;
    var b=this.buf, last=b[b.length-1]||[0,0,0], S=[{name:_('Загрузка'),col:RX_COL},{name:_('Отдача'),col:TX_COL}];
    this.chart(this._svg, S, b, fmtRate);
    this._leg.innerHTML=S.map(function(s,i){
      return '<span><i style="background:'+s.col+'"></i>'+s.name+' <b>'+fmtRate(last[i+1])+'</b></span>'; }).join('');
  },

  pushSample: function(rx,tx){
    var now=Math.round(Date.now()/1000), b=this.buf;
    // the browser clock may differ from the router's: never draw backwards
    if(b.length && now<=b[b.length-1][0]) now=b[b.length-1][0]+1;
    // the counters start from zero again after a restart, which reads as a negative rate
    b.push([now,Math.max(0,+rx||0),Math.max(0,+tx||0)]);
    while(b.length>this.MAXPTS || (b.length>2 && now-b[0][0]>5400)) b.shift();
    this.drawChart();
  },

  drawPingChart: function(){
    var self=this; if(!self._pingsvg) return Promise.resolve();
    var have=self._pingHist; self._pingHist=null;   // the first draw came with the page
    return (have!=null ? Promise.resolve(have) : self.exec(['ping-history'])).then(function(csv){
      var b=(csv||'').trim().split('\n').map(function(l){ var f=l.split(','); return [+f[0],parseInt(f[1])]; })
        .filter(function(p){ return p[0]>0 && !isNaN(p[1]); }).slice(-90);
      self.chart(self._pingsvg,[{name:_('Пинг'),col:RX_COL}],b,function(v){ return v+' мс'; },true);
      if(self._pingleg && b.length){
        var v=b.map(function(p){ return p[1]; });
        self._pingleg.textContent=_('сейчас')+' '+v[v.length-1]+' мс · '+_('мин')+' '+Math.min.apply(null,v)+' · '+_('макс')+' '+Math.max.apply(null,v);
      }
    });
  },

  // header + rows; an empty table says so instead of showing bare titles
  table: function(titles, rows, empty, cls){
    var t=E('table',{'class':'table mk-resp'+(cls?' '+cls:'')},[
      E('tr',{'class':'tr table-titles'}, titles.map(function(x){ return E('th',{'class':'th'},[x]); })) ]);
    rows.forEach(function(r){
      t.appendChild(E('tr',{'class':'tr'}, r.map(function(c,i){
        return E('td',{'class':'td','data-label':titles[i]},[c]); }))); });
    if(!rows.length) t.appendChild(E('tr',{'class':'tr'},[ E('td',{'class':'td mk-dim',colspan:String(titles.length)},[empty]) ]));
    return t;
  },
  fill: function(host, node){ host.innerHTML=''; host.appendChild(node); },

  loadTunnels: function(force){
    var self=this; if(!self._tuns) return Promise.resolve();
    // plain call uses the CLI's 300s exit-IP cache; force=true re-probes
    return self.exec(force?['tunnels','fresh']:['tunnels']).then(function(t){
      if(self._stopped) return self.paintStopped();
      var rows=[];
      (t||'').trim().split('\n').forEach(function(l){
        // name|servers|socks|exit; the name is "default" or "<group label> [<lists>]",
        // and both it and the servers may hold '|'
        var f=tail(l,2), m=f&&f[0].match(/^(default|.*?\])\|(.*)$/); if(!m) return;
        rows.push({name:m[1],srv:m[2],socks:f[1],exit:f[2],ok:!!(f[2]&&f[2]!=='—')});
      });
      var d=rows.filter(function(r){ return r.name==='default'; })[0];
      if(self._hero && d) self._hero.exit.textContent=d.ok?d.exit:_('нет выхода');
      self.fill(self._tuns, self.table([_('Туннель'),_('Сервер'),_('Внешний IP'),'SOCKS5',_('Состояние')],
        rows.map(function(r){ return [ E('b',{},[self.tunName(r.name)]), self.shortName(r.srv)||'—', r.exit||'—', r.socks,
          E('span',{'class':r.ok?'mk-up':'mk-down'},[r.ok?_('работает'):_('нет выхода')]) ]; }), _('нет туннелей')));
    });
  },

  loadClients: function(){
    var self=this; if(!self._clients) return Promise.resolve();
    return self.exec(['clients']).then(function(t){
      var rows=[];
      (t||'').trim().split('\n').forEach(function(l){
        var f=l.split('|'), n=f.length; if(n<5) return;   // ip|host|conns|routed|bytes
        var host=f.slice(1,n-3).join('|'), routed=parseInt(f[n-2])||0;
        rows.push([ host==='?'?'—':host, f[0], f[n-3],
          routed>0 ? E('b',{'class':'mk-up'},[String(routed)]) : E('span',{'class':'mk-dim'},['—']), self.fmtBytes(f[n-1]) ]);
      });
      self.fill(self._clients, self.table([_('Устройство'),'IP',_('Соединений'),_('Через туннель'),_('Трафик')], rows, _('нет активных устройств')));
    });
  },

  runSelfcheck: function(){
    var self=this;
    self.fill(self._scout, E('div',{'class':'mk-hint'},[_('Проверяю выходы и сервисы, это 10–20 секунд…')]));
    return self.exec(['selfcheck']).then(function(t){
      var code=function(c){ c=parseInt(c); var ok=(c>=200&&c<400);
        return E('span',{'class':ok?'mk-up':'mk-down'},[ isNaN(c)?'—':ok?_('открывается'):c?_('ошибка')+' '+c:_('нет ответа') ]); };
      var rows=[];
      (t||'').trim().split('\n').forEach(function(l){
        var f=tail(l,5); if(!f) return;   // name|exit|country|yt|tg|dc
        rows.push([ E('b',{},[self.tunName(f[0])]), f[1], f[2], code(f[3]), code(f[4]), code(f[5]) ]);
      });
      self.fill(self._scout, self.table([_('Туннель'),_('Внешний IP'),_('Страна'),'YouTube','Telegram','Discord'], rows, _('нет туннелей')));
      return null;
    });
  },

  // One row per check from `meownetvpn health`; the worst one drives the header
  // badge. Deliberately per-tunnel — a single global "connected" hid a dead
  // group tunnel for a whole day.
  loadHealth: function(){
    var self=this; if(!self._checks) return Promise.resolve();
    return self.exec(['health']).then(function(t){
      if(self._stopped) return self.paintStopped();
      var rows=(t||'').trim().split('\n').filter(function(l){ return l.indexOf('check|')===0; });
      var rank={ok:0,na:1,warn:2,bad:3}, worst='ok', bad=0, list=[];
      rows.forEach(function(l){
        // `emit` interpolates the group label into field 3 unescaped, so a label
        // containing '|' shifted every later field: f[4] stopped being the fix
        // command and the button ran whatever word landed there (`stop` is a real
        // subcommand — it drops all routed traffic). The fix is always the LAST
        // field, the message is everything between; and only the three commands
        // `meownetvpn health` can actually ask for are ever executed.
        var f=l.split('|'), sev=f[2]||'na', wide=(f.length>4);
        var fix=wide?f[f.length-1]:'';
        var txt=f.slice(3, wide?f.length-1:f.length).join('|');
        if(!FIXES[fix]) fix='';
        if((rank[sev]||0)>(rank[worst]||0)) worst=sev;
        if((rank[sev]||0)>1) bad++;
        var word={warn:_('внимание'),bad:_('ошибка')}[sev];   // never by colour alone
        var row=E('div',{'class':'mk-chk '+sev},[ E('i',{}), E('span',{},[txt]) ]);
        if(word) row.appendChild(E('b',{'class':sev==='bad'?'mk-down':'mk-warn'},[word]));
        if(fix) row.appendChild(E('button',{'class':'btn cbi-button cbi-button-action important',
          click: ui.createHandlerFn(self,function(){
            return self.exec(fix.split(' ')).then(function(){ return self.loadHealth(); });
          })}, [_('Исправить')]));
        list.push([rank[sev]||0,row]);
      });
      if(!rows.length) self.fill(self._checks, E('div',{'class':'mk-hint'},[_('нет данных')]));
      else {
        // all is well: one line, details on demand. Something is wrong: it is open, worst
        // first. A list the person folded or unfolded stays that way until the state changes
        list.sort(function(a,b){ return b[0]-a[0]; });
        if(self._chkBad!==bad){ self._chkBad=bad; self._chkOpen=bad>0; }
        var det=E('details',{},[ E('summary',{'class':bad?(worst==='bad'?'mk-down':'mk-warn'):'mk-up'},
          [ bad ? _('Требуют внимания: ')+bad+_(' из ')+rows.length : _('Все проверки пройдены: ')+rows.length ]) ]
          .concat(list.map(function(x){ return x[1]; })));
        if(self._chkOpen) det.setAttribute('open','');
        det.addEventListener('toggle',function(){ self._chkOpen=det.open; });
        self.fill(self._checks, det);
      }
      if(self._badge){
        var m={ok:['ok',_('всё работает')],warn:['warn',_('есть замечания')],
               bad:['bad',_('есть проблемы')],na:['',_('mesh-нода')]}[worst]||['',''];
        self._badge.className='mk-badge '+m[0]; self._badge.textContent=m[1];
      }
      return worst;
    });
  },

  // Stopped on purpose: probing would only list the missing parts as faults, and the
  // rows of the previous run would keep saying the tunnels work.
  paintStopped: function(){
    if(this._checks) this.fill(this._checks, E('div',{'class':'mk-hint'},[_('Туннель остановлен, трафик идёт напрямую. Проверки появятся после запуска.')]));
    if(this._tuns) this.fill(this._tuns, E('div',{'class':'mk-hint'},[_('Туннель остановлен.')]));
    if(this._hero) this._hero.exit.textContent='—';
    if(this._badge){ this._badge.className='mk-badge bad'; this._badge.textContent=_('остановлено'); }
  },

  loadEvents: function(){
    var self=this; if(!self._events) return Promise.resolve();
    return self.exec(['events','60']).then(function(t){
      var rows=(t||'').trim().split('\n').filter(function(l){ return l.indexOf('|')>0; }).reverse().map(function(l){
        var f=l.split('|'), cls=f[1]==='bad'?'mk-down':(f[1]==='warn'?'mk-warn':'');   // time|severity|source|text
        return [ E('span',{'class':'t'},[f[0]||'']), f[2]||'', E('span',{'class':cls},[f.slice(3).join('|')]) ];
      });
      self.fill(self._events, self.table([_('Время'),_('Источник'),_('Событие')], rows, _('событий пока нет'),'mk-ev'));
    });
  },

  refreshStatus: function(){
    var self=this;
    if(!self._v && !self._badge) return Promise.resolve();   // page has no live status widgets
    // the header asks once on its own and pages ask again on load: one fork is enough
    if(self._rsP) return self._rsP;
    // ui-status = status + traffic rates in one CLI fork (the 5s hot path); what
    // loadBase brought is used while it is fresh, so the state is there at once
    var pre=self._pre&&Date.now()-self._pre.t<4000 ? self._pre.out : null;
    return self._rsP=(pre ? Promise.resolve(pre) : this.exec(['ui-status'])).then(function(out){
      var s=self.parse(out);
      if(self._ver && s.version) self._ver.textContent='v'+s.version;
      var svc=(s.service==='running'), xray=(s.xray==='up'), tun=(s.tun2socks==='up');
      var connected=svc&&xray&&tun;
      if(self._v){
        var set=function(node,cls,txt){ node.className=cls; node.textContent=txt; };
        set(self._v.service, svc?'mk-up':'mk-down', svc?_('работает'):_('остановлен'));
        set(self._v.tunnel, connected?'mk-up':(xray?'mk-warn':'mk-down'),
            connected?_('подключён'):(xray?_('только xray'):_('недоступен')));
        self._v.server.textContent=s.server||'—';
        self._v.subnets.textContent=s.subnets||'—';
      }
      if(self._hero) self.paintHero(s, svc, xray, tun);
      // started, stopped or reconnected (here or elsewhere): what the page shows is
      // about the previous state. A failed request says nothing about the service.
      if(s.service){
        var st=connected?'up':(svc?'part':'off'), was=self._state;
        self._state=st; self._stopped=(st==='off');
        if(self._stopped){ if(was!==st) self.paintStopped(); }
        else if(was && was!==st) setTimeout(function(){ self.loadHealth(); self.loadTunnels(); }, 2000);
      }
      // pages showing the check list let loadHealth own the badge
      if(self._badge && !self._checks){
        self._badge.className='mk-badge '+(connected?'ok':(svc?'warn':'bad'));
        self._badge.textContent=connected?_('подключено'):(svc?_('связь нестабильна'):_('остановлено'));
      }
      self._showBtn('start', !svc); self._showBtn('stop', svc); self._showBtn('restart', svc); self._setBtn('test', !connected);
      self._setBtn('speed', !connected); self._setBtn('ping', !connected);
      return s;
    }).finally(function(){ self._rsP=null; });
  },

  // the overview's state block, repainted by every 5 s ui-status tick
  paintHero: function(s, svc, xray, tun){
    var h=this._hero, ok=svc&&xray&&tun;
    h.state.className='mk-state '+(ok?'mk-up':(svc?'mk-warn':'mk-down'));
    h.stateTxt.textContent= ok?_('Подключено'):(svc?_('Связь нестабильна'):_('Остановлено'));
    // "<label> (<address>:<port>)": the label may carry quota and expiry after '|'
    var m=String(s.server||'').match(/^(.*?)(?: \(([^()]*)\))?$/)||[];
    h.server.textContent=this.shortName(m[1])||'—';
    if(h.addr) h.addr.textContent=m[2]||'—';
    h.subnets.textContent=s.subnets||'—';
    if(h.rx && s.rx_rate!=null){ h.rx.textContent=fmtRate(+s.rx_rate); h.tx.textContent=fmtRate(+s.tx_rate); }
  },

  // page header: brand, what this page is, module version, live connection state
  brandBar: function(){
    var ver=this._ver=E('span',{'class':'mk-ver'},['…']);   // filled by refreshStatus
    var self=this;
    this._badge=E('span',{'class':'mk-badge'},['…']);
    // every page carries the badge, not only those that poll the status
    setTimeout(function(){ self.refreshStatus(); self.checkStale(); }, 0);
    return E('div',{'class':'mk-head'},[ E('h2',{},['MeowNet']), ver, this._badge ]);
  },

  tunName: function(n){ return n==='default' ? _('Основной туннель') : n; },

  // "YouTube — видео и YouTube Music" for a list id; unknown ids stay as they are
  listName: function(n){ var i=LIST_INFO[n]; return i ? (i[1] ? i[0]+' — '+i[1] : i[0]) : n; },

  // one section in the stock style: title, optional description, content
  panel: function(title, hint, children){
    var kids=[E('h3',{},[title])];
    if(hint) kids.push(E('div',{'class':'cbi-section-descr'},[hint]));
    return E('div',{'class':'cbi-section mk-panel'}, kids.concat(children||[]));
  },

  // coloured latency pill; kind 'rt' = through the server (TLS+exit+request),
  // 'net' = ICMP to the entry; failed = measured and got no answer at all
  latPill: function(ms, kind, prefix, failed){
    var n=parseInt(ms), g=(kind==='rt')?500:60, y=(kind==='rt')?1000:120;
    var cls=isNaN(n)?(failed?'bad':''):(n<=g?'ok':(n<=y?'warn':'bad'));
    return E('span',{'class':'mk-pill '+cls},[(prefix||'')+(isNaN(n)?(failed?'нет ответа':'—'):n+' мс')]);
  },

  // build a view that carries every helper above (copying non-enumerable proto
  // methods too) plus this page's load/render. `require` hands callers a singleton
  // instance, so this is an instance method: lib.page({ load, render }).
  page: function(extra){
    var proto=Object.getPrototypeOf(this), props={};
    Object.getOwnPropertyNames(proto).forEach(function(k){
      if(k!=='constructor' && k!=='page') props[k]=proto[k];
    });
    Object.keys(extra||{}).forEach(function(k){ props[k]=extra[k]; });
    return view.extend(props);
  }
});

return Base;
